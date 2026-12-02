import { Router, type Request, type Response } from 'express';
import {
  chatHistoryQuerySchema,
  sendMessageRequestSchema,
  type ChatHistoryQuery,
  type SendMessageRequest,
} from '@support/shared';
import { z } from 'zod';
import { getProvider } from '../../ai';
import { logger } from '../../config/logger';
import { currentUserId, requireAuth } from '../../middleware/requireAuth';
import { chatLimiter } from '../../middleware/rateLimit';
import { validate } from '../../middleware/validate';
import { toMessageDto } from '../conversations/conversation.service';
import {
  DIRECT_ANSWER_MODEL,
  getChatHistory,
  prepareTurn,
  persistAssistantReply,
  sendMessage,
} from './chat.service';
import { getQuotaStatus } from './quota.service';

export const chatRouter = Router();

chatRouter.use(requireAuth);

const idempotencyKeySchema = z.string().min(8).max(128).optional();

function readIdempotencyKey(req: Request): string | undefined {
  const parsed = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
  return parsed.success ? parsed.data : undefined;
}

chatRouter.get('/quota', async (req: Request, res: Response) => {
  res.json(await getQuotaStatus(currentUserId(req)));
});

// Named by the brief. Returns the caller's chat log as a flat, newest-first
// list across every thread, which is a different view from the conversation
// routes rather than a duplicate of them.
chatRouter.get(
  '/history',
  validate(chatHistoryQuerySchema, 'query'),
  async (req: Request, res: Response) => {
    const query = req.query as unknown as ChatHistoryQuery;
    res.json(await getChatHistory(currentUserId(req), query));
  },
);

chatRouter.post(
  '/send',
  chatLimiter,
  validate(sendMessageRequestSchema),
  async (req: Request, res: Response) => {
    const { message, conversationId } = req.body as SendMessageRequest;
    res.json(
      await sendMessage(currentUserId(req), message, conversationId, readIdempotencyKey(req)),
    );
  },
);

function sse(res: Response, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

chatRouter.post(
  '/stream',
  chatLimiter,
  validate(sendMessageRequestSchema),
  async (req: Request, res: Response) => {
    const userId = currentUserId(req);
    const { message, conversationId } = req.body as SendMessageRequest;

    // Everything that can fail predictably runs before the headers go out.
    // Once the response is an open stream, an error can only be reported as a
    // stream event, and the client has already been told the request succeeded.
    const prepared = await prepareTurn(userId, message, conversationId, readIdempotencyKey(req));

    if ('replay' in prepared) {
      res.json(prepared.replay);
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // Stops nginx buffering the response, which would hold every token back
      // until the answer finished and defeat the point of streaming.
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();

    // Fires when the client disconnects or presses stop, and aborts the
    // upstream request so a cancelled answer stops costing quota immediately.
    const abort = new AbortController();
    res.on('close', () => abort.abort());

    const startedAt = Date.now();
    let content = '';

    sse(res, 'meta', {
      conversationId: String(prepared.conversationId),
      userMessage: toMessageDto(prepared.userMessage),
      citations: prepared.citations,
      grounded: prepared.grounded,
      isNewConversation: prepared.isNewConversation,
    });

    try {
      let model: string;
      let tokensIn: number | null = null;
      let tokensOut: number | null = null;
      let costUsd: number | null = null;
      let finishReason = 'stop';

      // Both of these already have their text. Replaying it in pieces keeps
      // the client's rendering path identical to a generated answer.
      const replay = prepared.directAnswer ?? prepared.cached?.answer ?? null;

      if (replay) {
        model = prepared.directAnswer ? DIRECT_ANSWER_MODEL : (prepared.cached?.model ?? 'unknown');
        for (const word of replay.split(' ')) {
          if (abort.signal.aborted) break;
          const piece = content ? ` ${word}` : word;
          content += piece;
          sse(res, 'delta', { text: piece });
        }
      } else {
        const stream = getProvider().stream({
          messages: prepared.prompt,
          signal: abort.signal,
        });

        let next = await stream.next();
        while (!next.done) {
          content += next.value;
          sse(res, 'delta', { text: next.value });
          next = await stream.next();
        }

        model = next.value.model;
        tokensIn = next.value.tokensIn;
        tokensOut = next.value.tokensOut;
        costUsd = next.value.costUsd;
        finishReason = next.value.finishReason;
      }

      const partial = abort.signal.aborted && content.length > 0;

      // A stopped answer is still saved. Dropping it would leave the user
      // looking at text in the UI that vanishes on the next page load.
      if (content.trim()) {
        const assistant = await persistAssistantReply({
          prepared,
          userId,
          content,
          model,
          tokensIn,
          tokensOut,
          costUsd,
          latencyMs: Date.now() - startedAt,
          finishReason: partial ? 'aborted' : finishReason,
          partial,
          servedFromCache: Boolean(prepared.cached),
          question: message,
        });

        if (!res.writableEnded) {
          sse(res, 'done', {
            message: toMessageDto(assistant),
            escalation: prepared.escalation,
            latencyMs: Date.now() - startedAt,
          });
        }
      }
    } catch (err) {
      logger.error({ err, requestId: req.id }, 'streaming failed');
      if (!res.writableEnded) {
        sse(res, 'error', {
          message: 'The assistant stopped unexpectedly. Please try again.',
          requestId: req.id,
        });
      }
    } finally {
      if (!res.writableEnded) res.end();
    }
  },
);
