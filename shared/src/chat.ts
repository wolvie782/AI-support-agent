import { z } from 'zod';
import { objectIdSchema } from './common';

export const citationSchema = z.object({
  chunkId: z.string(),
  /** Document title, e.g. "Refunds and Cancellation". */
  title: z.string(),
  /**
   * Heading within the document. Several chunks of one document otherwise
   * produce identical-looking citations, which tells the reader nothing about
   * which part the answer came from.
   */
  section: z.string(),
  source: z.string(),
  snippet: z.string(),
  score: z.number(),
});

export const messageRoleSchema = z.enum(['user', 'assistant']);
export const feedbackValueSchema = z.enum(['up', 'down']);

export const messageSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  role: messageRoleSchema,
  content: z.string(),
  citations: z.array(citationSchema),
  /** Set when generation was stopped early, so the client can mark it as cut off. */
  partial: z.boolean(),
  model: z.string().nullable(),
  latencyMs: z.number().nullable(),
  feedback: feedbackValueSchema.nullable(),
  createdAt: z.iso.datetime(),
});

export const conversationStatusSchema = z.enum(['open', 'escalated', 'closed']);

export const conversationSchema = z.object({
  id: z.string(),
  title: z.string(),
  status: conversationStatusSchema,
  messageCount: z.number().int(),
  lastMessageAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
});

export const MAX_MESSAGE_LENGTH = 4000;

export const sendMessageRequestSchema = z.strictObject({
  /** Omitted to start a new conversation. */
  conversationId: objectIdSchema.optional(),
  message: z.string().trim().min(1, 'Type a message first.').max(MAX_MESSAGE_LENGTH),
});

export const sendMessageResponseSchema = z.object({
  conversation: conversationSchema,
  userMessage: messageSchema,
  assistantMessage: messageSchema,
});

export const renameConversationSchema = z.strictObject({
  title: z.string().trim().min(1, 'Title cannot be empty.').max(120),
});

export const setFeedbackSchema = z.strictObject({
  feedback: feedbackValueSchema.nullable(),
});

export const conversationListSchema = z.object({
  conversations: z.array(conversationSchema),
  nextCursor: z.string().nullable(),
});

/**
 * A flat chronological log of everything one user has said and been told,
 * newest first, across every thread.
 *
 * Distinct from the conversation endpoints, which are organised by thread.
 * This is the "give me my chat logs" view, so each entry carries the title of
 * the thread it came from and the log reads on its own.
 */
export const chatHistoryQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  /** Id of the last entry from the previous page. */
  cursor: objectIdSchema.optional(),
  /** Narrows the log to a single thread. */
  conversationId: objectIdSchema.optional(),
});

export const chatHistoryEntrySchema = messageSchema.extend({
  conversationTitle: z.string(),
});

export const chatHistorySchema = z.object({
  messages: z.array(chatHistoryEntrySchema),
  nextCursor: z.string().nullable(),
});

export type ChatHistoryQuery = z.infer<typeof chatHistoryQuerySchema>;
export type ChatHistoryEntry = z.infer<typeof chatHistoryEntrySchema>;
export type ChatHistory = z.infer<typeof chatHistorySchema>;

export const messageListSchema = z.object({
  conversation: conversationSchema,
  messages: z.array(messageSchema),
});

export type Citation = z.infer<typeof citationSchema>;
export type ChatMessage = z.infer<typeof messageSchema>;
export type Conversation = z.infer<typeof conversationSchema>;
export type ConversationStatus = z.infer<typeof conversationStatusSchema>;
export type FeedbackValue = z.infer<typeof feedbackValueSchema>;
export type SendMessageRequest = z.infer<typeof sendMessageRequestSchema>;
export type SendMessageResponse = z.infer<typeof sendMessageResponseSchema>;
export type ConversationList = z.infer<typeof conversationListSchema>;
export type MessageList = z.infer<typeof messageListSchema>;
