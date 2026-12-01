import { useMemo, useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router';
import { MessageSquare, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import type { Conversation } from '@support/shared';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Field } from '@/components/ui/Field';
import { ConversationListSkeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import { cn } from '@/lib/cn';
import {
  useConversationList,
  useDeleteConversation,
  useRenameConversation,
} from '@/features/chat/useConversations';

function relativeDate(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diff / 60_000);

  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { conversationId } = useParams<{ conversationId: string }>();
  const navigate = useNavigate();
  const toast = useToast();

  const { data, isLoading } = useConversationList();
  const rename = useRenameConversation();
  const remove = useDeleteConversation();

  const [query, setQuery] = useState('');
  const [renaming, setRenaming] = useState<Conversation | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleting, setDeleting] = useState<Conversation | null>(null);

  const conversations = data?.conversations ?? [];

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(needle));
  }, [conversations, query]);

  async function confirmRename() {
    if (!renaming || !renameValue.trim()) return;
    try {
      await rename.mutateAsync({ id: renaming.id, title: renameValue.trim() });
      setRenaming(null);
      toast.success('Conversation renamed.');
    } catch {
      toast.error('Could not rename that conversation.');
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    const wasOpen = deleting.id === conversationId;

    try {
      await remove.mutateAsync(deleting.id);
      setDeleting(null);
      toast.success('Conversation deleted.');
      // Leaving the user on a thread that no longer exists would show an
      // error screen, so navigate away first.
      if (wasOpen) await navigate('/chat', { replace: true });
    } catch {
      toast.error('Could not delete that conversation.');
    }
  }

  return (
    <div className="flex h-full flex-col bg-surface">
      <div className="space-y-3 p-3">
        <Button
          onClick={() => {
            void navigate('/chat');
            onNavigate?.();
          }}
          className="w-full"
        >
          <Plus aria-hidden className="size-4" />
          New conversation
        </Button>

        {conversations.length > 4 && (
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-ink-faint"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search conversations"
              aria-label="Search conversations"
              className="w-full rounded-[--radius-field] border border-border-subtle bg-canvas py-1.5 pl-8 pr-2 text-sm text-ink outline-none placeholder:text-ink-faint focus-visible:border-accent"
            />
          </div>
        )}
      </div>

      <nav
        aria-label="Conversation history"
        className="scrollbar-slim min-h-0 flex-1 overflow-y-auto px-2 pb-3"
      >
        {isLoading ? (
          <ConversationListSkeleton />
        ) : !filtered.length ? (
          <p className="px-3 py-6 text-center text-sm text-ink-faint">
            {query ? 'Nothing matches that search.' : 'Your conversations will appear here.'}
          </p>
        ) : (
          <ul className="space-y-0.5">
            {filtered.map((conversation) => (
              <li key={conversation.id} className="group relative">
                <NavLink
                  to={`/chat/${conversation.id}`}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      'block rounded-[--radius-field] px-2.5 py-2 pr-14 transition-colors',
                      isActive
                        ? 'bg-accent-soft text-ink'
                        : 'text-ink-muted hover:bg-surface-raised hover:text-ink',
                    )
                  }
                >
                  <span className="flex items-center gap-2">
                    <MessageSquare aria-hidden className="size-3.5 shrink-0 opacity-60" />
                    <span className="truncate text-sm font-medium">{conversation.title}</span>
                  </span>
                  <span className="mt-0.5 block pl-5.5 text-[0.6875rem] text-ink-faint">
                    {relativeDate(conversation.lastMessageAt)}
                    {conversation.status === 'escalated' && ' · with support'}
                  </span>
                </NavLink>

                {/* Revealed on hover to keep the list calm, but a touch
                    device has no hover state, which would leave rename and
                    delete permanently invisible there. */}
                <div className="absolute right-1.5 top-1.5 flex gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                  <button
                    type="button"
                    onClick={() => {
                      setRenaming(conversation);
                      setRenameValue(conversation.title);
                    }}
                    aria-label={`Rename ${conversation.title}`}
                    className="rounded p-1 text-ink-faint transition-colors hover:bg-canvas hover:text-ink"
                  >
                    <Pencil aria-hidden className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleting(conversation)}
                    aria-label={`Delete ${conversation.title}`}
                    className="rounded p-1 text-ink-faint transition-colors hover:bg-canvas hover:text-danger"
                  >
                    <Trash2 aria-hidden className="size-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </nav>

      <Dialog
        open={renaming !== null}
        title="Rename conversation"
        confirmLabel="Save"
        loading={rename.isPending}
        onConfirm={() => void confirmRename()}
        onCancel={() => setRenaming(null)}
      >
        <Field
          label="Title"
          value={renameValue}
          maxLength={120}
          autoFocus
          onChange={(e) => setRenameValue(e.target.value)}
        />
      </Dialog>

      <Dialog
        open={deleting !== null}
        title="Delete this conversation?"
        description="The conversation and every message in it will be removed. This cannot be undone."
        confirmLabel="Delete"
        destructive
        loading={remove.isPending}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

export function SidebarCloseButton({ onClose }: { onClose: () => void }) {
  return (
    <button
      type="button"
      onClick={onClose}
      aria-label="Close menu"
      className="rounded p-1.5 text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink lg:hidden"
    >
      <X aria-hidden className="size-4" />
    </button>
  );
}
