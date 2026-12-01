import { useState } from 'react';
import { Check, Copy, FileText, Sparkles, ThumbsDown, ThumbsUp } from 'lucide-react';
import type { ChatMessage, Citation } from '@support/shared';
import { cn } from '@/lib/cn';
import { Markdown } from './Markdown';

function CitationChips({ citations }: { citations: Citation[] }) {
  const [open, setOpen] = useState<string | null>(null);

  if (!citations.length) return null;

  return (
    <div className="mt-3 space-y-2">
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs font-medium text-ink-faint">Sources</span>
        {citations.map((citation, index) => {
          const isOpen = open === citation.chunkId;
          return (
            <button
              key={citation.chunkId}
              type="button"
              onClick={() => setOpen(isOpen ? null : citation.chunkId)}
              aria-expanded={isOpen}
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs',
                'transition-colors duration-150',
                isOpen
                  ? 'border-accent bg-accent-soft text-ink'
                  : 'border-border-strong text-ink-muted hover:border-ink-faint hover:text-ink',
              )}
            >
              <FileText aria-hidden className="size-3" />
              <span className="font-medium">[{index + 1}]</span>
              {/* The section, not the document. Several chunks of one page
                  otherwise render as identical chips that say nothing about
                  which part the answer came from. */}
              <span className="max-w-[11rem] truncate">
                {citation.section || citation.title}
              </span>
            </button>
          );
        })}
      </div>

      {open && (
        <blockquote className="animate-rise rounded-[--radius-field] border border-border-subtle bg-surface-raised p-3 text-xs leading-relaxed text-ink-muted">
          <cite className="mb-1 block not-italic font-medium text-ink">
            {citations.find((c) => c.chunkId === open)?.title}
          </cite>
          {citations.find((c) => c.chunkId === open)?.snippet}
        </blockquote>
      )}
    </div>
  );
}

interface MessageBubbleProps {
  message: ChatMessage;
  onFeedback?: (feedback: 'up' | 'down' | null) => void;
}

export function MessageBubble({ message, onFeedback }: MessageBubbleProps) {
  const [copied, setCopied] = useState(false);
  const isUser = message.role === 'user';

  async function copy() {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard access can be denied or unavailable over plain http. The
      // text is still selectable, so there is nothing useful to report.
    }
  }

  if (isUser) {
    return (
      <div className="flex justify-end">
        <div className="max-w-[85%] rounded-[--radius-card] rounded-br-sm bg-accent px-4 py-2.5 text-accent-ink sm:max-w-[70%]">
          <p className="whitespace-pre-wrap text-[0.9375rem] leading-relaxed">{message.content}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="group flex gap-3">
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
        <Sparkles aria-hidden className="size-3.5" />
      </div>

      <div className="min-w-0 flex-1">
        <Markdown>{message.content}</Markdown>

        {message.partial && (
          <p className="mt-2 text-xs italic text-ink-faint">This answer was stopped early.</p>
        )}

        <CitationChips citations={message.citations} />

        {/* Revealed on hover for pointer users, always reachable by keyboard,
            and always visible on touch, which has no hover state at all. */}
        <div className="mt-2 flex items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
          <button
            type="button"
            onClick={copy}
            aria-label={copied ? 'Copied' : 'Copy answer'}
            className="rounded p-1.5 text-ink-faint transition-colors hover:bg-surface-raised hover:text-ink"
          >
            {copied ? (
              <Check aria-hidden className="size-3.5 text-success" />
            ) : (
              <Copy aria-hidden className="size-3.5" />
            )}
          </button>

          {onFeedback && (
            <>
              <button
                type="button"
                onClick={() => onFeedback(message.feedback === 'up' ? null : 'up')}
                aria-label="This answer was helpful"
                aria-pressed={message.feedback === 'up'}
                className={cn(
                  'rounded p-1.5 transition-colors hover:bg-surface-raised',
                  message.feedback === 'up' ? 'text-success' : 'text-ink-faint hover:text-ink',
                )}
              >
                <ThumbsUp aria-hidden className="size-3.5" />
              </button>

              <button
                type="button"
                onClick={() => onFeedback(message.feedback === 'down' ? null : 'down')}
                aria-label="This answer was not helpful"
                aria-pressed={message.feedback === 'down'}
                className={cn(
                  'rounded p-1.5 transition-colors hover:bg-surface-raised',
                  message.feedback === 'down' ? 'text-danger' : 'text-ink-faint hover:text-ink',
                )}
              >
                <ThumbsDown aria-hidden className="size-3.5" />
              </button>
            </>
          )}

          {/* A cached reply returns in single-digit milliseconds, which reads
              as a broken "0.0s". Below a second it is shown in ms. */}
          {message.latencyMs != null && message.latencyMs > 0 && (
            <span className="ml-1 text-[0.6875rem] tabular-nums text-ink-faint">
              {message.latencyMs < 1000
                ? `${message.latencyMs} ms`
                : `${(message.latencyMs / 1000).toFixed(1)} s`}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}

export function TypingIndicator() {
  return (
    <div className="flex gap-3">
      <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent">
        <Sparkles aria-hidden className="size-3.5" />
      </div>
      <div className="flex items-center gap-1 py-2" aria-label="The assistant is typing">
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className="size-1.5 rounded-full bg-ink-faint"
            style={{ animation: 'blink 1.3s ease-in-out infinite', animationDelay: `${i * 0.16}s` }}
          />
        ))}
      </div>
    </div>
  );
}
