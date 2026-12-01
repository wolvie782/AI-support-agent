import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Button';

interface DialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}

/**
 * Built on the native <dialog>, which gives focus trapping, Escape to close
 * and inertness of the page behind it without reimplementing any of it.
 */
export function Dialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  destructive = false,
  loading = false,
  onConfirm,
  onCancel,
  children,
}: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    // Fires for Escape as well as a programmatic close, so the parent's state
    // cannot drift out of sync with what is on screen.
    const handleCancel = (event: Event) => {
      event.preventDefault();
      if (!loading) onCancel();
    };

    dialog.addEventListener('cancel', handleCancel);
    return () => dialog.removeEventListener('cancel', handleCancel);
  }, [loading, onCancel]);

  // A closed <dialog> still keeps its contents in the DOM, where they remain
  // reachable by label and by id even though nobody can see them. Not
  // rendering it at all keeps the accessibility tree honest.
  if (!open || typeof document === 'undefined') return null;

  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby="dialog-title"
      className="m-auto w-[calc(100vw-2rem)] max-w-md rounded-[--radius-card] border border-border-subtle bg-surface p-0 text-ink shadow-lifted backdrop:bg-black/40 backdrop:backdrop-blur-sm"
    >
      <div className="p-5">
        <h2 id="dialog-title" className="text-base font-semibold">
          {title}
        </h2>

        {description && <p className="mt-1.5 text-sm text-ink-muted">{description}</p>}
        {children && <div className="mt-4">{children}</div>}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="secondary" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? 'danger' : 'primary'}
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </dialog>,
    document.body,
  );
}
