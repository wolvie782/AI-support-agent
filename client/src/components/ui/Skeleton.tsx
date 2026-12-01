import type { CSSProperties } from 'react';
import { cn } from '@/lib/cn';

export function Skeleton({ className, style }: { className?: string; style?: CSSProperties }) {
  return (
    <div
      aria-hidden
      style={style}
      className={cn('animate-pulse rounded-md bg-surface-raised', className)}
    />
  );
}

/** Mirrors the shape of a loaded thread so the sidebar does not jump on load. */
export function ConversationListSkeleton() {
  return (
    <div className="space-y-1.5 p-2" aria-hidden>
      {Array.from({ length: 6 }).map((_, i) => (
        <div key={i} className="space-y-2 rounded-[--radius-field] p-2.5">
          <Skeleton className="h-3.5" style={{ width: `${60 + ((i * 13) % 35)}%` }} />
          <Skeleton className="h-2.5 w-16" />
        </div>
      ))}
    </div>
  );
}

export function MessageSkeleton() {
  return (
    <div className="space-y-6 py-6" aria-hidden>
      {Array.from({ length: 3 }).map((_, i) => (
        <div key={i} className={cn('flex gap-3', i % 2 === 0 && 'justify-end')}>
          <div className={cn('max-w-[75%] flex-1 space-y-2', i % 2 === 0 && 'max-w-[55%]')}>
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
