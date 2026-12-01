import mongoose from 'mongoose';
import type { ChatMessage, Conversation as ConversationDto } from '@support/shared';
import { Conversation, type ConversationDocument } from '../../db/models/Conversation';
import { Message, type MessageDocument } from '../../db/models/Message';
import { AppError } from '../../utils/AppError';

export function toConversationDto(doc: ConversationDocument): ConversationDto {
  return {
    id: String(doc._id),
    title: doc.title,
    status: doc.status as ConversationDto['status'],
    messageCount: doc.messageCount,
    lastMessageAt: doc.lastMessageAt.toISOString(),
    createdAt: doc.createdAt.toISOString(),
  };
}

export function toMessageDto(doc: MessageDocument): ChatMessage {
  return {
    id: String(doc._id),
    conversationId: String(doc.conversationId),
    role: doc.role as ChatMessage['role'],
    content: doc.content,
    citations: doc.citations.map((c) => ({
      chunkId: c.chunkId,
      title: c.title,
      section: c.section ?? '',
      source: c.source,
      snippet: c.snippet,
      score: c.score,
    })),
    partial: doc.partial,
    model: doc.model ?? null,
    latencyMs: doc.latencyMs ?? null,
    feedback: (doc.feedback ?? null) as ChatMessage['feedback'],
    createdAt: doc.createdAt.toISOString(),
  };
}

/**
 * The single place a conversation is resolved from a client-supplied id.
 * Ownership is part of the query rather than a check afterwards, so there is
 * no path that loads a row first and forgets to compare the owner.
 *
 * A conversation belonging to someone else is reported as missing, not
 * forbidden: a 403 would confirm the id exists and let an attacker enumerate.
 */
export async function requireOwnedConversation(
  conversationId: string,
  userId: string,
): Promise<ConversationDocument> {
  if (!mongoose.isValidObjectId(conversationId)) throw AppError.notFound('Conversation not found.');

  const conversation = await Conversation.findOne({ _id: conversationId, userId });
  if (!conversation) throw AppError.notFound('Conversation not found.');

  return conversation;
}

export async function listConversations(userId: string, limit: number, cursor?: string) {
  const query: Record<string, unknown> = { userId };

  // Keyset pagination on the indexed sort key. Skip/offset degrades as the
  // history grows and can repeat or drop rows when new messages arrive mid-scroll.
  if (cursor) {
    const after = new Date(cursor);
    if (Number.isNaN(after.getTime())) throw AppError.badRequest('Invalid cursor.');
    // sanitizeFilter is on globally, which rewrites any `$` operator it finds
    // into a literal comparison. That is what stops a request body smuggling
    // an operator into a filter, but it cannot tell this deliberate range
    // query apart from one, so it is marked as trusted explicitly.
    query.lastMessageAt = mongoose.trusted({ $lt: after });
  }

  const docs = await Conversation.find(query)
    .sort({ lastMessageAt: -1 })
    .limit(limit + 1);

  const hasMore = docs.length > limit;
  const page = hasMore ? docs.slice(0, limit) : docs;

  return {
    conversations: page.map(toConversationDto),
    nextCursor: hasMore ? (page.at(-1)?.lastMessageAt.toISOString() ?? null) : null,
  };
}

export async function getConversationWithMessages(conversationId: string, userId: string) {
  const conversation = await requireOwnedConversation(conversationId, userId);

  // _id breaks the tie. Timestamps are millisecond resolution, so a question
  // and its answer can share one when the reply comes from the cache, and the
  // order of the pair would then be undefined. ObjectIds increase
  // monotonically within a process, so they order the pair correctly.
  const messages = await Message.find({ conversationId: conversation._id, userId }).sort({
    createdAt: 1,
    _id: 1,
  });

  return {
    conversation: toConversationDto(conversation),
    messages: messages.map(toMessageDto),
  };
}

export async function renameConversation(conversationId: string, userId: string, title: string) {
  const conversation = await requireOwnedConversation(conversationId, userId);
  conversation.title = title;
  await conversation.save();
  return toConversationDto(conversation);
}

export async function deleteConversation(conversationId: string, userId: string): Promise<void> {
  const conversation = await requireOwnedConversation(conversationId, userId);

  // Messages go first. If the conversation were removed first and this failed,
  // the messages would be unreachable but still stored.
  await Message.deleteMany({ conversationId: conversation._id, userId });
  await conversation.deleteOne();
}

export async function setMessageFeedback(
  messageId: string,
  userId: string,
  feedback: 'up' | 'down' | null,
) {
  if (!mongoose.isValidObjectId(messageId)) throw AppError.notFound('Message not found.');

  const message = await Message.findOneAndUpdate(
    { _id: messageId, userId, role: 'assistant' },
    { $set: { feedback } },
    { returnDocument: 'after' },
  );

  if (!message) throw AppError.notFound('Message not found.');
  return toMessageDto(message);
}

/** Derives a readable title from the opening question, since the user never names a thread. */
export function deriveTitle(firstMessage: string): string {
  const cleaned = firstMessage.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= 60) return cleaned;
  const cut = cleaned.slice(0, 60);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 30 ? cut.slice(0, lastSpace) : cut).trimEnd()}...`;
}
