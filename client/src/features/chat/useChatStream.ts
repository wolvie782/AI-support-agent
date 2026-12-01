import { useCallback, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ApiError, ChatMessage, Citation, MessageList } from '@support/shared';
import { getAccessToken } from '@/lib/apiClient';
import { conversationKeys } from './useConversations';

export interface StreamingState {
  text: string;
  citations: Citation[];
  grounded: boolean;
}

interface SendOptions {
  message: string;
  conversationId?: string | undefined;
  onConversationCreated?: (id: string) => void;
}

function readCookie(name: string): string {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]!) : '';
}

/**
 * Drives the SSE chat endpoint.
 *
 * fetch is used rather than EventSource because the request must be a POST
 * carrying a body and an Authorization header, and EventSource supports
 * neither. The tradeoff is parsing the event framing by hand, which is what
 * the buffering below does.
 */
export function useChatStream() {
  const queryClient = useQueryClient();
  const [streaming, setStreaming] = useState<StreamingState | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    abortRef.current?.abort();
  }, []);

  const send = useCallback(
    async ({ message, conversationId, onConversationCreated }: SendOptions) => {
      const controller = new AbortController();
      abortRef.current = controller;

      setError(null);
      setPendingQuestion(message);
      setStreaming({ text: '', citations: [], grounded: false });

      let activeConversationId = conversationId;

      try {
        const response = await fetch('/api/chat/stream', {
          method: 'POST',
          credentials: 'include',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${getAccessToken() ?? ''}`,
            'X-CSRF-Token': readCookie('csrf_token'),
            // Lets the server collapse a retry of the same send rather than
            // producing a duplicate message.
            'Idempotency-Key': crypto.randomUUID(),
          },
          body: JSON.stringify({ message, ...(conversationId ? { conversationId } : {}) }),
        });

        if (!response.ok) {
          const payload = (await response.json().catch(() => null)) as ApiError | null;
          throw new Error(payload?.error?.message ?? 'The assistant could not be reached.');
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error('Streaming is not supported in this browser.');

        const decoder = new TextDecoder();
        let buffer = '';
        let accumulated = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          buffer += decoder.decode(value, { stream: true });

          // Events are separated by a blank line. The trailing fragment is
          // kept, since a chunk boundary can land mid-event.
          const events = buffer.split('\n\n');
          buffer = events.pop() ?? '';

          for (const raw of events) {
            const nameLine = raw.split('\n').find((l) => l.startsWith('event:'));
            const dataLine = raw.split('\n').find((l) => l.startsWith('data:'));
            if (!nameLine || !dataLine) continue;

            const name = nameLine.slice(6).trim();
            let payload: Record<string, unknown>;
            try {
              payload = JSON.parse(dataLine.slice(5).trim());
            } catch {
              continue;
            }

            if (name === 'meta') {
              const id = payload.conversationId as string;
              if (!activeConversationId) {
                activeConversationId = id;
                onConversationCreated?.(id);
              }
              setStreaming({
                text: '',
                citations: (payload.citations as Citation[]) ?? [],
                grounded: Boolean(payload.grounded),
              });
            }

            if (name === 'delta') {
              accumulated += (payload.text as string) ?? '';
              setStreaming((s) => (s ? { ...s, text: accumulated } : s));
            }

            if (name === 'done') {
              const saved = payload.message as ChatMessage;
              const key = conversationKeys.detail(activeConversationId ?? '');

              // The saved message replaces the streamed text in place, so the
              // bubble does not blank out and refill while a refetch lands.
              queryClient.setQueryData<MessageList>(key, (current) =>
                current
                  ? { ...current, messages: [...current.messages, saved] }
                  : current,
              );
            }

            if (name === 'error') {
              throw new Error((payload.message as string) ?? 'The assistant stopped unexpectedly.');
            }
          }
        }
      } catch (err) {
        // An abort is the user pressing stop, not a failure to report.
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Something went wrong.');
        }
      } finally {
        abortRef.current = null;
        setStreaming(null);
        setPendingQuestion(null);

        await Promise.all([
          queryClient.invalidateQueries({ queryKey: conversationKeys.list() }),
          queryClient.invalidateQueries({ queryKey: conversationKeys.quota }),
          activeConversationId
            ? queryClient.invalidateQueries({
                queryKey: conversationKeys.detail(activeConversationId),
              })
            : Promise.resolve(),
        ]);
      }
    },
    [queryClient],
  );

  return {
    send,
    stop,
    streaming,
    pendingQuestion,
    error,
    clearError: useCallback(() => setError(null), []),
    isStreaming: streaming !== null,
  };
}
