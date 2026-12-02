import mongoose, { type QueryFilter, type Types } from 'mongoose';
import type { ChatHistory, ChatHistoryQuery, Citation, SendMessageResponse } from '@support/shared';
import { getProvider } from '../../ai';
import { buildMessages } from '../../ai/prompt';
import type { ChatTurn } from '../../ai/provider';
import { logger } from '../../config/logger';
import { Conversation } from '../../db/models/Conversation';
import { User } from '../../db/models/User';
import { Message, type MessageAttrs, type MessageDocument } from '../../db/models/Message';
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
import { answerSmallTalk, detectSmallTalk } from './smalltalk.service';

const HISTORY_LIMIT = 8;

/** Recorded as the author of replies the app wrote itself, so metrics do not
 * count them as model output. */
export const DIRECT_ANSWER_MODEL = 'built-in';

/**
 * The user's whole chat log, newest first, across every thread.
 *
 * Paginated on _id rather than createdAt. ObjectIds embed their creation time
 * and increase monotonically, so one indexed field gives both the ordering and
 * a cursor that cannot land mid-tie, which createdAt alone can when two
 * messages share a millisecond.
 */
export async function getChatHistory(
  userId: string,
  { limit, cursor, conversationId }: ChatHistoryQuery,
): Promise<ChatHistory> {
  const filter: QueryFilter<MessageAttrs> = { userId };

  if (conversationId) {
    // Resolved through the ownership check rather than trusted from the query
    // string, so this cannot be used to read another user's thread.
    const conversation = await requireOwnedConversation(conversationId, userId);
    filter.conversationId = conversation._id;
  }

  if (cursor) filter._id = mongoose.trusted({ $lt: new mongoose.Types.ObjectId(cursor) });

  const found = await Message.find(filter)
    .sort({ _id: -1 })
    .limit(limit + 1);

  const hasMore = found.length > limit;
  const page = hasMore ? found.slice(0, limit) : found;

  // Titles fetched in one query keyed by the ids actually present, rather than
  // one lookup per message.
  const titles = new Map<string, string>();
  const ids = [...new Set(page.map((m) => String(m.conversationId)))];

  if (ids.length) {
    const conversations = await Conversation.find({
      _id: mongoose.trusted({ $in: ids.map((id) => new mongoose.Types.ObjectId(id)) }),
      userId,
    }).select('title');

    for (const c of conversations) titles.set(String(c._id), c.title);
  }

  return {
    messages: page.map((message) => ({
      ...toMessageDto(message),
      conversationTitle: titles.get(String(message.conversationId)) ?? 'Untitled conversation',
    })),
    nextCursor: hasMore && page.length ? String(page[page.length - 1]!._id) : null,
  };
}

export interface PreparedTurn {
  conversationId: Types.ObjectId;
  userMessage: MessageDocument;
  citations: Citation[];
  grounded: boolean;
  prompt: ChatTurn[];
  cached: { answer: string; model: string } | null;
  /** Answered here rather than by a model, so the provider is skipped entirely. */
  directAnswer: string | null;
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

  // Checked before the quota: a greeting makes no upstream call, so spending
  // one of the day's messages on "hi" would be charging for nothing.
  const smallTalk = detectSmallTalk(text);
  if (!smallTalk) await assertWithinDailyQuota(userId);

  const conversation = conversationId
    ? await requireOwnedConversation(conversationId, userId)
    : await Conversation.create({
        userId,
        // "hi" makes a poor thread title, and the real subject arrives next.
        title: smallTalk ? 'New conversation' : deriveTitle(text),
      });

  const isNewConversation = !conversationId;

  const history = await loadHistory(conversation._id, userId);
  const { citations, grounded } = smallTalk
    ? { citations: [], grounded: false }
    : await retrieve(text);

  const userMessage = await Message.create({
    conversationId: conversation._id,
    userId,
    role: 'user',
    content: text,
    ...(idempotencyKey ? { idempotencyKey } : {}),
  });

  // A greeting is not a failure to answer, so it must not count toward the
  // run of unanswered questions that triggers a handoff. Otherwise saying
  // hello twice would open a support ticket.
  const ungrounded =
    grounded || smallTalk ? 0 : (await countConsecutiveUngrounded(conversation._id, userId)) + 1;
  const reason = smallTalk ? null : detectEscalation(text, ungrounded);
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
    directAnswer: smallTalk ? await answerSmallTalk(smallTalk, await firstName(userId)) : null,
    cached: smallTalk ? null : await readCachedAnswer(text, citations),
    escalation,
    isNewConversation,
  };
}

/** Greets by first name only, since a full legal name reads oddly in a hello. */
async function firstName(userId: string): Promise<string | undefined> {
  const user = await User.findById(userId).select('name');
  return user?.name.trim().split(/\s+/)[0];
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

  if (prepared.directAnswer) {
    content = prepared.directAnswer;
    model = DIRECT_ANSWER_MODEL;
  } else if (prepared.cached) {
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
