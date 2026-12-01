import type { Citation } from '@support/shared';
import { env } from '../../config/env';
import { KnowledgeChunk, type KnowledgeChunkAttrs } from '../../db/models/KnowledgeChunk';
import { embed } from './embedding.service';
import { Bm25Index, cosineSimilarity } from './lexical';

interface CachedCorpus {
  chunks: (KnowledgeChunkAttrs & { id: string })[];
  bm25: Bm25Index;
  loadedAt: number;
}

let cache: CachedCorpus | null = null;
const CORPUS_TTL_MS = 5 * 60_000;

/**
 * The corpus is small and changes only when the seed script runs, so it is
 * held in memory rather than read per question. Scoring a few dozen chunks is
 * then arithmetic on arrays, with no database round trip on the hot path.
 */
async function loadCorpus(): Promise<CachedCorpus> {
  if (cache && Date.now() - cache.loadedAt < CORPUS_TTL_MS) return cache;

  const docs = await KnowledgeChunk.find().lean();
  const chunks = docs.map((d) => ({ ...d, id: String(d._id) }));

  cache = {
    chunks,
    bm25: new Bm25Index(chunks.map((c) => ({ id: c.id, tokens: c.tokens }))),
    loadedAt: Date.now(),
  };

  return cache;
}

export function invalidateCorpusCache(): void {
  cache = null;
}

/**
 * Reciprocal rank fusion. Combining the two rankings by position rather than
 * by raw score avoids having to put a BM25 score and a cosine similarity on a
 * common scale, which they are not: one is unbounded and corpus-dependent, the
 * other sits in [-1, 1]. Rank is comparable without any tuning.
 */
const RRF_K = 60;

function fuse(rankings: string[][]): Map<string, number> {
  const fused = new Map<string, number>();

  for (const ranking of rankings) {
    ranking.forEach((id, index) => {
      fused.set(id, (fused.get(id) ?? 0) + 1 / (RRF_K + index + 1));
    });
  }

  return fused;
}

export interface RetrievalResult {
  citations: Citation[];
  /** False when nothing cleared the relevance floor, which the prompt turns into a refusal. */
  grounded: boolean;
}

export async function retrieve(question: string): Promise<RetrievalResult> {
  const corpus = await loadCorpus();
  if (!corpus.chunks.length) return { citations: [], grounded: false };

  const lexicalScores = corpus.bm25.score(question);
  const lexicalRanking = [...lexicalScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);

  const queryVector = await embed(question);
  const semanticScores = new Map<string, number>();

  if (queryVector.length) {
    for (const chunk of corpus.chunks) {
      if (!chunk.embedding.length) continue;
      semanticScores.set(chunk.id, cosineSimilarity(queryVector, chunk.embedding));
    }
  }

  const semanticRanking = [...semanticScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([id]) => id);

  const rankings = [lexicalRanking, semanticRanking].filter((r) => r.length);
  if (!rankings.length) return { citations: [], grounded: false };

  const fused = fuse(rankings);
  const byId = new Map(corpus.chunks.map((c) => [c.id, c]));

  const ranked = [...fused.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, env.RAG_TOP_K)
    .map(([id, fusedScore]) => ({ chunk: byId.get(id)!, fusedScore }))
    .filter((r) => r.chunk);

  // The floor is applied to the strongest underlying signal rather than the
  // fused value, because RRF always returns something for any query. Without
  // it an unrelated question would still retrieve the four least-unrelated
  // chunks and the model would answer confidently from them.
  const relevant = ranked.filter(({ chunk }) => {
    const semantic = semanticScores.get(chunk.id) ?? 0;
    const lexical = lexicalScores.get(chunk.id) ?? 0;
    return semantic >= env.RAG_MIN_SCORE || lexical > 0;
  });

  return {
    citations: relevant.map(({ chunk }) => ({
      chunkId: chunk.id,
      title: chunk.title,
      section: chunk.section,
      source: chunk.source,
      snippet: chunk.content.slice(0, 400),
      score: Number((semanticScores.get(chunk.id) ?? 0).toFixed(4)),
    })),
    grounded: relevant.length > 0,
  };
}
