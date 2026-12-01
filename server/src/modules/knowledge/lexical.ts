import { tokenize } from './chunker';

const K1 = 1.5;
const B = 0.75;

export interface LexicalDoc {
  id: string;
  tokens: string[];
}

/**
 * BM25 over the chunk corpus.
 *
 * Pure vector search is weak on exactly the queries support gets most: error
 * codes, plan names, literal strings like `E_QUOTA_EXCEEDED`. An embedding
 * maps those to roughly the same place as any other short token, where an
 * exact term match is decisive. Running both and fusing the ranks covers the
 * paraphrased question and the copy-pasted error code with one retriever.
 */
export class Bm25Index {
  private readonly docs: LexicalDoc[];
  private readonly avgLength: number;
  private readonly docFrequency = new Map<string, number>();

  constructor(docs: LexicalDoc[]) {
    this.docs = docs;
    this.avgLength = docs.length
      ? docs.reduce((sum, d) => sum + d.tokens.length, 0) / docs.length
      : 0;

    for (const doc of docs) {
      for (const term of new Set(doc.tokens)) {
        this.docFrequency.set(term, (this.docFrequency.get(term) ?? 0) + 1);
      }
    }
  }

  private idf(term: string): number {
    const n = this.docs.length;
    const df = this.docFrequency.get(term) ?? 0;
    // Smoothed so a term present in every document scores at zero rather than
    // going negative and actively penalising a match.
    return Math.log(1 + (n - df + 0.5) / (df + 0.5));
  }

  score(query: string): Map<string, number> {
    const queryTerms = tokenize(query);
    const scores = new Map<string, number>();
    if (!queryTerms.length || !this.docs.length) return scores;

    for (const doc of this.docs) {
      const counts = new Map<string, number>();
      for (const t of doc.tokens) counts.set(t, (counts.get(t) ?? 0) + 1);

      let total = 0;
      for (const term of queryTerms) {
        const tf = counts.get(term);
        if (!tf) continue;
        const norm = tf * (K1 + 1);
        const denom = tf + K1 * (1 - B + (B * doc.tokens.length) / (this.avgLength || 1));
        total += this.idf(term) * (norm / denom);
      }

      if (total > 0) scores.set(doc.id, total);
    }

    return scores;
  }
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || !a.length) return 0;

  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!;
    magA += a[i]! * a[i]!;
    magB += b[i]! * b[i]!;
  }

  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom === 0 ? 0 : dot / denom;
}
