import mongoose, { type QueryFilter } from 'mongoose';
import { Conversation } from '../../db/models/Conversation';
import { Message, type MessageAttrs } from '../../db/models/Message';
import { Ticket } from '../../db/models/Ticket';
import { User } from '../../db/models/User';

export interface DashboardMetrics {
  totals: {
    users: number;
    conversations: number;
    messages: number;
    openTickets: number;
  };
  usage: {
    totalTokens: number;
    totalCostUsd: number;
    cacheHitRate: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
  };
  quality: {
    groundedRate: number;
    escalationRate: number;
    thumbsDownRate: number;
  };
  messagesPerDay: { date: string; count: number }[];
  topDocuments: { source: string; retrievals: number }[];
}

function since(days: number): Date {
  return new Date(Date.now() - days * 86_400_000);
}

const pct = (part: number, whole: number) => (whole === 0 ? 0 : Number((part / whole).toFixed(4)));

export async function getDashboardMetrics(days = 14): Promise<DashboardMetrics> {
  const from = since(days);
  const assistantFilter: QueryFilter<MessageAttrs> = {
    role: 'assistant',
    createdAt: mongoose.trusted({ $gte: from }),
  };

  const [
    users,
    conversations,
    messages,
    openTickets,
    usageRows,
    latencies,
    assistantTotal,
    groundedCount,
    thumbsDown,
    escalatedCount,
    perDay,
    documents,
  ] = await Promise.all([
    User.countDocuments(),
    Conversation.countDocuments(),
    Message.countDocuments(),
    Ticket.countDocuments({ status: 'open' }),

    Message.aggregate<{ tokens: number; cost: number; cached: number }>([
      { $match: assistantFilter },
      {
        $group: {
          _id: null,
          tokens: {
            $sum: { $add: [{ $ifNull: ['$tokensIn', 0] }, { $ifNull: ['$tokensOut', 0] }] },
          },
          cost: { $sum: { $ifNull: ['$costUsd', 0] } },
          cached: { $sum: { $cond: ['$servedFromCache', 1, 0] } },
        },
      },
    ]),

    // Percentiles are computed in the app rather than with $percentile so the
    // query does not depend on a server version. The projection keeps only the
    // one number needed, so the transfer stays small.
    Message.find({ ...assistantFilter, latencyMs: mongoose.trusted({ $ne: null }) })
      .select('latencyMs')
      .sort({ latencyMs: 1 })
      .lean(),

    Message.countDocuments(assistantFilter),
    Message.countDocuments({
      ...assistantFilter,
      'citations.0': mongoose.trusted({ $exists: true }),
    }),
    Message.countDocuments({ ...assistantFilter, feedback: 'down' }),
    Conversation.countDocuments({ status: 'escalated' }),

    Message.aggregate<{ _id: string; count: number }>([
      { $match: { createdAt: mongoose.trusted({ $gte: from }) } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),

    // Which documentation the assistant actually leans on. A page that never
    // gets retrieved is either missing or unfindable, and a question that
    // retrieves nothing is a content gap worth filling.
    Message.aggregate<{ _id: string; retrievals: number }>([
      { $match: assistantFilter },
      { $unwind: '$citations' },
      { $group: { _id: '$citations.source', retrievals: { $sum: 1 } } },
      { $sort: { retrievals: -1 } },
      { $limit: 8 },
    ]),
  ]);

  const usage = usageRows[0] ?? { tokens: 0, cost: 0, cached: 0 };
  const latencyValues = latencies.map((l) => l.latencyMs ?? 0);
  const total = latencyValues.reduce((sum, v) => sum + v, 0);

  return {
    totals: { users, conversations, messages, openTickets },
    usage: {
      totalTokens: usage.tokens,
      totalCostUsd: Number(usage.cost.toFixed(4)),
      cacheHitRate: pct(usage.cached, assistantTotal),
      avgLatencyMs: latencyValues.length ? Math.round(total / latencyValues.length) : 0,
      p95LatencyMs: latencyValues.length
        ? (latencyValues[
            Math.min(latencyValues.length - 1, Math.floor(latencyValues.length * 0.95))
          ] ?? 0)
        : 0,
    },
    quality: {
      groundedRate: pct(groundedCount, assistantTotal),
      escalationRate: pct(escalatedCount, conversations),
      thumbsDownRate: pct(thumbsDown, assistantTotal),
    },
    messagesPerDay: perDay.map((d) => ({ date: d._id, count: d.count })),
    topDocuments: documents.map((d) => ({ source: d._id, retrievals: d.retrievals })),
  };
}
