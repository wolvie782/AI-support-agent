import mongoose from 'mongoose';
import { env } from '../../config/env';
import { Message } from '../../db/models/Message';
import { DIRECT_ANSWER_MODEL } from './chat.service';
import { AppError } from '../../utils/AppError';

function startOfUtcDay(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export interface QuotaStatus {
  used: number;
  limit: number;
  remaining: number;
  resetsAt: string;
}

export async function getQuotaStatus(userId: string): Promise<QuotaStatus> {
  /*
   * Counts replies that actually reached the model, not messages sent.
   *
   * The cap exists to stop one person draining an upstream allowance shared
   * by the whole account. A greeting answered here, or an answer served from
   * cache, costs that allowance nothing, so charging for it would just be a
   * smaller product for no saving. Bursts are the rate limiter's job.
   */
  const used = await Message.countDocuments({
    userId,
    role: 'assistant',
    servedFromCache: mongoose.trusted({ $ne: true }),
    model: mongoose.trusted({ $nin: [DIRECT_ANSWER_MODEL, null] }),
    createdAt: mongoose.trusted({ $gte: startOfUtcDay() }),
  });

  const resetsAt = new Date(startOfUtcDay().getTime() + 86_400_000);

  return {
    used,
    limit: env.AI_DAILY_MESSAGE_LIMIT,
    remaining: Math.max(0, env.AI_DAILY_MESSAGE_LIMIT - used),
    resetsAt: resetsAt.toISOString(),
  };
}

/**
 * The upstream free tier quota is pooled across the whole account, so without
 * a per-user ceiling one client can spend everyone else's allowance. The rate
 * limiter handles bursts; this handles sustained use over a day.
 */
export async function assertWithinDailyQuota(userId: string): Promise<QuotaStatus> {
  const status = await getQuotaStatus(userId);

  if (status.remaining <= 0) {
    throw AppError.quotaExceeded(
      `You have reached the daily limit of ${status.limit} messages. It resets at midnight UTC.`,
    );
  }

  return status;
}
