import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowLeft } from 'lucide-react';
import { Skeleton } from '@/components/ui/Skeleton';
import { api } from '@/lib/apiClient';

interface Metrics {
  totals: { users: number; conversations: number; messages: number; openTickets: number };
  usage: {
    totalTokens: number;
    totalCostUsd: number;
    cacheHitRate: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
  };
  quality: { groundedRate: number; escalationRate: number; thumbsDownRate: number };
  messagesPerDay: { date: string; count: number }[];
  topDocuments: { source: string; retrievals: number }[];
}

const percent = (value: number) => `${Math.round(value * 100)}%`;

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-[--radius-card] border border-border-subtle bg-surface p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-faint">{label}</p>
      <p className="mt-1.5 text-2xl font-semibold tabular-nums text-ink">{value}</p>
      {hint && <p className="mt-0.5 text-xs text-ink-muted">{hint}</p>}
    </div>
  );
}

export function AdminPage() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['metrics'],
    queryFn: async () => {
      const { data } = await api.get<Metrics>('/metrics');
      return data;
    },
    refetchInterval: 30_000,
  });

  return (
    <div className="scrollbar-slim flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl space-y-6 p-4 sm:p-6">
        <div className="flex items-center gap-3">
          <Link
            to="/chat"
            className="rounded p-1.5 text-ink-muted transition-colors hover:bg-surface-raised hover:text-ink"
            aria-label="Back to chat"
          >
            <ArrowLeft aria-hidden className="size-4" />
          </Link>
          <div>
            <h1 className="text-lg font-semibold text-ink">Support metrics</h1>
            <p className="text-sm text-ink-muted">Last 14 days, refreshed every 30 seconds.</p>
          </div>
        </div>

        {isError && (
          <div role="alert" className="rounded-[--radius-card] border border-danger/40 bg-danger-soft p-4 text-sm">
            Could not load metrics. You may not have access to this page.
          </div>
        )}

        {isLoading && (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="h-24" />
            ))}
          </div>
        )}

        {data && (
          <>
            <section aria-label="Totals" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Users" value={String(data.totals.users)} />
              <Stat label="Conversations" value={String(data.totals.conversations)} />
              <Stat label="Messages" value={String(data.totals.messages)} />
              <Stat
                label="Open tickets"
                value={String(data.totals.openTickets)}
                hint="Waiting on a human"
              />
            </section>

            <section aria-label="Quality" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat
                label="Grounded answers"
                value={percent(data.quality.groundedRate)}
                hint="Backed by a cited source"
              />
              <Stat
                label="Escalated"
                value={percent(data.quality.escalationRate)}
                hint="Handed to a human"
              />
              <Stat
                label="Rated unhelpful"
                value={percent(data.quality.thumbsDownRate)}
              />
              <Stat
                label="Served from cache"
                value={percent(data.usage.cacheHitRate)}
                hint="Cost no upstream quota"
              />
            </section>

            <section aria-label="Performance" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Average latency" value={`${data.usage.avgLatencyMs} ms`} />
              <Stat
                label="p95 latency"
                value={`${data.usage.p95LatencyMs} ms`}
                hint="Worst case for most users"
              />
              <Stat label="Tokens used" value={data.usage.totalTokens.toLocaleString()} />
              <Stat label="Spend" value={`$${data.usage.totalCostUsd.toFixed(2)}`} />
            </section>

            <section className="rounded-[--radius-card] border border-border-subtle bg-surface p-4">
              <h2 className="text-sm font-semibold text-ink">Messages per day</h2>
              {data.messagesPerDay.length ? (
                <div className="mt-4 h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.messagesPerDay} margin={{ left: -20, right: 4 }}>
                      <CartesianGrid
                        strokeDasharray="3 3"
                        vertical={false}
                        stroke="var(--color-border-subtle)"
                      />
                      <XAxis
                        dataKey="date"
                        tick={{ fontSize: 11, fill: 'var(--color-ink-faint)' }}
                        tickFormatter={(v: string) => v.slice(5)}
                        axisLine={false}
                        tickLine={false}
                      />
                      <YAxis
                        tick={{ fontSize: 11, fill: 'var(--color-ink-faint)' }}
                        axisLine={false}
                        tickLine={false}
                        allowDecimals={false}
                      />
                      <Tooltip
                        cursor={{ fill: 'var(--color-surface-raised)' }}
                        contentStyle={{
                          background: 'var(--color-surface)',
                          border: '1px solid var(--color-border-strong)',
                          borderRadius: 10,
                          fontSize: 12,
                          color: 'var(--color-ink)',
                        }}
                      />
                      <Bar dataKey="count" fill="var(--color-accent)" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="py-10 text-center text-sm text-ink-faint">No activity yet.</p>
              )}
            </section>

            <section className="rounded-[--radius-card] border border-border-subtle bg-surface p-4">
              <h2 className="text-sm font-semibold text-ink">Most used documentation</h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                A page that never appears here is either missing or hard to find. That is usually
                where the next content gap is.
              </p>

              {data.topDocuments.length ? (
                <ul className="mt-4 space-y-2.5">
                  {data.topDocuments.map((doc) => {
                    const max = data.topDocuments[0]?.retrievals || 1;
                    return (
                      <li key={doc.source}>
                        <div className="flex items-baseline justify-between text-sm">
                          <span className="font-medium text-ink">{doc.source}</span>
                          <span className="tabular-nums text-ink-muted">{doc.retrievals}</span>
                        </div>
                        <div
                          className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-raised"
                          role="presentation"
                        >
                          <div
                            className="h-full rounded-full bg-accent"
                            style={{ width: `${(doc.retrievals / max) * 100}%` }}
                          />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className="py-8 text-center text-sm text-ink-faint">
                  Nothing retrieved yet.
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
