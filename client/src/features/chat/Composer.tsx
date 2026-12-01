import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { MAX_MESSAGE_LENGTH } from '@support/shared';
import { cn } from '@/lib/cn';

interface ComposerProps {
  onSend: (message: string) => void;
  onStop: () => void;
  isStreaming: boolean;
  disabled?: boolean;
  disabledReason?: string;
}

export function Composer({
  onSend,
  onStop,
  isStreaming,
  disabled = false,
  disabledReason,
}: ComposerProps) {
  const [value, setValue] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Grows with the content up to a ceiling, so a long question is visible
  // while the composer never eats the whole conversation.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
  }, [value]);

  const trimmed = value.trim();
  const tooLong = trimmed.length > MAX_MESSAGE_LENGTH;
  const canSend = trimmed.length > 0 && !tooLong && !isStreaming && !disabled;

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;

    onSend(trimmed);
    setValue('');
    textareaRef.current?.focus();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter breaks the line, which is what people expect
    // from a chat box rather than a form field.
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <div className="border-t border-border-subtle bg-canvas/85 backdrop-blur-sm">
      <form onSubmit={submit} className="mx-auto w-full max-w-3xl px-4 py-3">
        <div
          className={cn(
            'flex items-end gap-2 rounded-[--radius-card] border bg-surface p-2 shadow-soft',
            'transition-colors duration-150',
            tooLong ? 'border-danger' : 'border-border-strong focus-within:border-accent',
          )}
        >
          <label htmlFor="composer" className="sr-only">
            Ask a question
          </label>

          <textarea
            id="composer"
            ref={textareaRef}
            rows={1}
            value={value}
            disabled={disabled}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              disabled
                ? (disabledReason ?? 'Unavailable')
                : 'Ask about billing, your account, anything…'
            }
            className="scrollbar-slim max-h-[200px] flex-1 resize-none bg-transparent px-2 py-2 text-[0.9375rem] text-ink outline-none placeholder:text-ink-faint disabled:cursor-not-allowed"
          />

          {isStreaming ? (
            <button
              type="button"
              onClick={onStop}
              aria-label="Stop generating"
              className="flex size-9 shrink-0 items-center justify-center rounded-[--radius-field] bg-surface-raised text-ink transition-colors hover:bg-border-subtle"
            >
              <Square aria-hidden className="size-3.5 fill-current" />
            </button>
          ) : (
            <button
              type="submit"
              disabled={!canSend}
              aria-label="Send message"
              className="flex size-9 shrink-0 items-center justify-center rounded-[--radius-field] bg-accent text-accent-ink transition-all hover:bg-accent-hover active:scale-95 disabled:cursor-not-allowed disabled:opacity-40 disabled:active:scale-100"
            >
              <ArrowUp aria-hidden className="size-4" />
            </button>
          )}
        </div>

        <div className="mt-1.5 flex items-center justify-between px-1 text-[0.6875rem] text-ink-faint">
          <span>{disabled ? disabledReason : 'Enter to send, Shift and Enter for a new line'}</span>
          {trimmed.length > MAX_MESSAGE_LENGTH * 0.8 && (
            <span className={cn(tooLong && 'font-medium text-danger')}>
              {trimmed.length} / {MAX_MESSAGE_LENGTH}
            </span>
          )}
        </div>
      </form>
    </div>
  );
}
