import mongoose, { type Types } from 'mongoose';
import type { Citation, SendMessageResponse } from '@support/shared';
import { getProvider } from '../../ai';
import { buildMessages } from '../../ai/prompt';
import type { ChatTurn } from '../../ai/provider';
import { logger } from '../../config/logger';
import { Conversation } from '../../db/models/Conversation';
import { Message, type MessageDocument } from '../../db/models/Message';
import { AppError } from '../../utils/AppError';
import { retrieve } from '../knowledge/retrieval.service';
import {
  deriveTitle,
  requireOwnedConversation,
  toConversationDto,
  toMessageDto,
} from '../conversations/conversation.service';
import { readCachedAnswer, writeCachedAnswer } from './cache.service';
import { assertWithinDailyQuota } from './quota.service';
import { countConsecutiveUngrounded, detectEscalation, escalate } from './escalation.service';

const HISTORY_LIMIT = 8;

export interface PreparedTurn {
  conversationId: Types.ObjectId;
  userMessage: MessageDocument;
  citations: Citation[];
  grounded: boolean;
  prompt: ChatTurn[];
  cached: { answer: string; model: string } | null;
  escalation: Awaited<ReturnType<typeof escalate>>;
  isNewConversation: boolean;
}

/**
 * Everything that must happen before a single token is generated: quota,
 * idempotency, conversation resolution, retrieval and prompt assembly.
 *
 * Shared by the buffered and streaming endpoints so the two cannot drift. The
 * streaming path needs this to complete before it opens the SSE response,
 * because once headers are sent a failure can no longer be reported as a
 * normal HTTP error.
 */
export async function prepareTurn(
  userId: string,
  text: string,
  conversationId: string | undefined,
  idempotencyKey: string | undefined,
): Promise<PreparedTurn | { replay: SendMessageResponse }> {
  if (idempotencyKey) {
    const replay = await findReplay(userId, idempotencyKey);
    if (replay) return { replay };
  }

  await assertWithinDailyQuota(userId);

  const conversation = conversationId
    ? await requireOwnedConversation(conversationId, userId)
    : await Conversation.create({ userId, title: deriveTitle(text) });

  const isNewConversation = !conversationId;

  const history = await loadHistory(conversation._id, userId);
  const { citations, grounded } = await retrieve(text);

  const userMessage = await Message.create({
    conversationId: conversation._id,
    userId,
    role: 'user',
    content: text,
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });

  const ungrounded = grounded
    ? 0
    : (await countConsecutiveUngrounded(conversation._id, userId)) + 1;
  const reason = detectEscalation(text, ungrounded);
  const escalation = reason
    ? await escalate(
        conversation._id,
        userId,
        reason,
        conversation.title,
        [...history.map((h) => `${h.role}: ${h.content}`), `user: ${text}`].slice(-6).join('\n'),
      )
    : null;

  return {
    conversationId: conversation._id,
    userMessage,
    citations,
    grounded,
    prompt: buildMessages(citations, grounded, history, text),
    cached: await readCachedAnswer(text, citations),
    escalation,
    isNewConversation,
  };
}

async function loadHistory(conversationId: Types.ObjectId, userId: string): Promise<ChatTurn[]> {
  const recent = await Message.find({ conversationId, userId })
    // Tie broken by _id for the same reason as the transcript: two messages
    // can share a millisecond, and replaying a swapped question and answer
    // into the prompt would misrepresent the conversation to the model.
    .sort({ createdAt: -1, _id: -1 })
    .limit(HISTORY_LIMIT)
    .select('role content');

  return recent.reverse().map((m) => ({ role: m.role as ChatTurn['role'], content: m.content }));
}

async function findReplay(
  userId: string,
  idempotencyKey: string,
): Promise<SendMessageResponse | null> {
  const existing = await Message.findOne({ userId, idempotencyKey });
  if (!existing) return null;

  const [conversation, assistant] = await Promise.all([
    Conversation.findOne({ _id: existing.conversationId, userId }),
    Message.findOne({
      conversationId: existing.conversationId,
      userId,
      role: 'assistant',
      createdAt: mongoose.trusted({ $gte: existing.createdAt }),
    }).sort({ createdAt: 1, _id: 1 }),
  ]);

  if (!conversation || !assistant) return null;

  logger.debug({ idempotencyKey }, 'replaying a previous send');
  return {
    conversation: toConversationDto(conversation),
    userMessage: toMessageDto(existing),
    assistantMessage: toMessageDto(assistant),
  };
}

export interface PersistArgs {
  prepared: PreparedTurn;
  userId: string;
  content: string;
  model: string;
  tokensIn?: number | null;
  tokensOut?: number | null;
  costUsd?: number | null;
  latencyMs: number;
  finishReason: string;
  partial?: boolean;
  servedFromCache?: boolean;
  question: string;
}

export async function persistAssistantReply(args: PersistArgs): Promise<MessageDocument> {
  const { prepared, userId, content, question } = args;

  const withNote = prepared.escalation ? `${content}\n\n${prepared.escalation.note}` : content;

  const assistant = await Message.create({
    conversationId: prepared.conversationId,
    userId,
    role: 'assistant',
    content: withNote,
    citations: prepared.citations,
    partial: args.partial ?? false,
    model: args.model,
    tokensIn: args.tokensIn ?? null,
    tokensOut: args.tokensOut ?? null,
    costUsd: args.costUsd ?? null,
    latencyMs: args.latencyMs,
    finishReason: args.finishReason,
    servedFromCache: args.servedFromCache ?? false,
  });

  await Conversation.updateOne(
    { _id: prepared.conversationId, userId },
    { $set: { lastMessageAt: new Date() }, $inc: { messageCount: 2 } },
  );

  // A truncated answer is not a correct one, so it is not cached, and neither
  // is one that came out of the cache already.
  if (!args.partial && !args.servedFromCache) {
    await writeCachedAnswer(question, prepared.citations, content, args.model);
  }

  return assistant;
}

export async function sendMessage(
  userId: string,
  text: string,
  conversationId: string | undefined,
  idempotencyKey: string | undefined,
): Promise<SendMessageResponse> {
  const prepared = await prepareTurn(userId, text, conversationId, idempotencyKey);
  if ('replay' in prepared) return prepared.replay;

  const startedAt = Date.now();

  let content: string;
  let model: string;
  let tokensIn: number | null = null;
  let tokensOut: number | null = null;
  let costUsd: number | null = null;
  let finishReason = 'stop';

  if (prepared.cached) {
    content = prepared.cached.answer;
    model = prepared.cached.model;
  } else {
    const result = await getProvider().complete({ messages: prepared.prompt });
    content = result.content;
    model = result.model;
    tokensIn = result.tokensIn;
    tokensOut = result.tokensOut;
    costUsd = result.costUsd;
    finishReason = result.finishReason;
  }

  const assistant = await persistAssistantReply({
    prepared,
    userId,
    content,
    model,
    tokensIn,
    tokensOut,
    costUsd,
    latencyMs: Date.now() - startedAt,
    finishReason,
    servedFromCache: Boolean(prepared.cached),
    question: text,
  });

  const conversation = await Conversation.findOne({ _id: prepared.conversationId, userId });
  if (!conversation) throw AppError.notFound('Conversation not found.');

  return {
    conversation: toConversationDto(conversation),
    userMessage: toMessageDto(prepared.userMessage),
    assistantMessage: toMessageDto(assistant),
  };
}
