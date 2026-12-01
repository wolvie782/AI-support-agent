import { createHash } from 'node:crypto';
import type { Citation } from '@support/shared';
import { env } from '../../config/env';
import { ResponseCache } from '../../db/models/ResponseCache';
import { logger } from '../../config/logger';

export interface CachedAnswer {
  answer: string;
  citations: Citation[];
  model: string;
}

/**
 * Normalising before hashing means "How do I get a refund?" and "how do i get
 * a refund" share an entry. Punctuation and case carry no meaning for the
 * answer, so treating them as distinct questions would throw away most of the
 * hit rate.
 */
function cacheKey(question: string, citations: Citation[]): string {
  const normalised = question
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const chunkIds = citations
    .map((c) => c.chunkId)
    .sort()
    .join(',');

  return createHash('sha256').update(`${normalised}::${chunkIds}`).digest('hex');
}

export async function readCachedAnswer(
  question: string,
  citations: Citation[],
): Promise<CachedAnswer | null> {
  // Only cached when grounded. An ungrounded reply is a refusal, and caching
  // it would keep refusing after the documentation gap is filled.
  if (!citations.length) return null;

  const key = cacheKey(question, citations);
  const hit = await ResponseCache.findOneAndUpdate(
    { key },
    { $inc: { hits: 1 } },
    { returnDocument: 'after' },
  );

  if (!hit) return null;

  logger.debug({ key, hits: hit.hits }, 'response cache hit');
  return {
    answer: hit.answer,
    citations: hit.citations as unknown as Citation[],
    model: hit.model,
  };
}

export async function writeCachedAnswer(
  question: string,
  citations: Citation[],
  answer: string,
  model: string,
): Promise<void> {
  if (!citations.length || !answer.trim()) return;

  await ResponseCache.updateOne(
    { key: cacheKey(question, citations) },
    {
      $set: {
        answer,
        citations,
        model,
        expiresAt: new Date(Date.now() + env.AI_CACHE_TTL_HOURS * 3_600_000),
      },
    },
    { upsert: true },
  );
}
