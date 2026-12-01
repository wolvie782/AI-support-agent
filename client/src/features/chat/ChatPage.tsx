import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { AlertTriangle, ArrowDown, MessagesSquare } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { MessageSkeleton } from '@/components/ui/Skeleton';
import { Composer } from './Composer';
import { MessageBubble, TypingIndicator } from './MessageBubble';
import { Markdown } from './Markdown';
import { useChatStream } from './useChatStream';
import { useConversation, useMessageFeedback, useQuota } from './useConversations';

const STARTERS = [
  'How long do I have to request a refund?',
  'What does the Team plan include?',
  'How do I turn on two factor authentication?',
  'My files are stuck syncing, what should I check?',
];

function EmptyState({ onPick }: { onPick: (prompt: string) => void }) {
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-4 py-12 text-center">
      <div className="mb-4 flex size-12 items-center justify-center rounded-[--radius-card] bg-accent-soft text-accent">
        <MessagesSquare aria-hidden className="size-6" />
      </div>

      <h2 className="text-lg font-semibold text-ink">How can I help?</h2>
      <p className="mt-1.5 max-w-sm text-sm text-ink-muted">
        I answer from the Northwind Cloud documentation and cite what I used. If I cannot find
        something, I will pass you to a human rather than guess.
      </p>

      <div className="mt-6 grid w-full max-w-xl gap-2 sm:grid-cols-2">
        {STARTERS.map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => onPick(prompt)}
            className="rounded-[--radius-field] border border-border-subtle bg-surface p-3 text-left text-sm text-ink-muted transition-colors hover:border-border-strong hover:bg-surface-raised hover:text-ink"
          >
            {prompt}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ChatPage() {
  const { conversationId } = useParams<{ conversationId: string }>();
  const navigate = useNavigate();

  const { data, isLoading } = useConversation(conversationId);
  const { data: quota } = useQuota();
  const feedback = useMessageFeedback();
  const { send, stop, streaming, pendingQuestion, error, clearError, isStreaming } =
    useChatStream();

  const scrollRef = useRef<HTMLDivElement>(null);
  const [pinnedToBottom, setPinnedToBottom] = useState(true);

  const messages = data?.messages ?? [];

  // Following the stream is only helpful while the user is already at the
  // bottom. Yanking them down mid-scroll is the usual way chat UIs get this
  // wrong, so the pin is released as soon as they scroll away.
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setPinnedToBottom(distance < 120);
  }, []);

  useEffect(() => {
    if (!pinnedToBottom) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages.length, streaming?.text, pendingQuestion, pinnedToBottom]);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setPinnedToBottom(true);
  }, []);

  const handleSend = useCallback(
    (message: string) => {
      setPinnedToBottom(true);
      void send({
        message,
        conversationId,
        onConversationCreated: (id) => {
          // Replaced rather than pushed, so Back leaves the chat instead of
          // returning to an empty "new conversation" screen.
          void navigate(`/chat/${id}`, { replace: true });
        },
      });
    },
    [conversationId, navigate, send],
  );

  const outOfQuota = quota ? quota.remaining <= 0 : false;
  const showEmpty = !conversationId && !messages.length && !isStreaming && !pendingQuestion;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="scrollbar-slim relative flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="mx-auto w-full max-w-3xl px-4">
          {conversationId && isLoading ? (
            <MessageSkeleton />
          ) : showEmpty ? (
            <EmptyState onPick={handleSend} />
          ) : (
            <div className="space-y-6 py-6">
              {messages.map((message) => (
                <MessageBubble
                  key={message.id}
                  message={message}
                  onFeedback={
                    message.role === 'assistant' && conversationId
                      ? (value) =>
                          feedback.mutate({
                            messageId: message.id,
                            conversationId,
                            feedback: value,
                          })
                      : undefined
                  }
                />
              ))}

              {/* Shown immediately on send so the question does not vanish
                  while the first token is still on its way. */}
              {pendingQuestion && !messages.some((m) => m.content === pendingQuestion) && (
                <div className="flex justify-end">
                  <div className="max-w-[85%] rounded-[--radius-card] rounded-br-sm bg-accent px-4 py-2.5 text-accent-ink opacity-70 sm:max-w-[70%]">
                    <p className="whitespace-pre-wrap text-[0.9375rem] leading-relaxed">
                      {pendingQuestion}
                    </p>
                  </div>
                </div>
              )}

              {streaming &&
                (streaming.text ? (
                  <div className="flex gap-3">
                    <div className="mt-0.5 size-7 shrink-0 rounded-full bg-accent-soft" />
                    <div
                      className="min-w-0 flex-1"
                      // Announced in whole updates rather than per token, so a
                      // screen reader is not spammed character by character.
                      aria-live="polite"
                      aria-atomic="false"
                    >
                      <Markdown>{streaming.text}</Markdown>
                    </div>
                  </div>
                ) : (
                  <TypingIndicator />
                ))}

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-[--radius-card] border border-danger/40 bg-danger-soft p-3"
                >
                  <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-danger" />
                  <div className="flex-1 text-sm text-ink">
                    <p>{error}</p>
                    <Button size="sm" variant="secondary" className="mt-2" onClick={clearError}>
                      Dismiss
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {!pinnedToBottom && (
        <div className="pointer-events-none relative">
          <button
            type="button"
            onClick={scrollToBottom}
            className="pointer-events-auto absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-border-strong bg-surface px-3 py-1.5 text-xs font-medium text-ink shadow-lifted transition-colors hover:bg-surface-raised"
          >
            <ArrowDown aria-hidden className="size-3.5" />
            Jump to latest
          </button>
        </div>
      )}

      <Composer
        onSend={handleSend}
        onStop={stop}
        isStreaming={isStreaming}
        disabled={outOfQuota}
        disabledReason={
          outOfQuota
            ? `You have used all ${quota?.limit ?? 0} messages for today. This resets at midnight UTC.`
            : undefined
        }
      />
    </div>
  );
}
