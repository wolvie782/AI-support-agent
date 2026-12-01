import { beforeEach, describe, expect, it } from 'vitest';
import { KnowledgeChunk } from '../../src/db/models/KnowledgeChunk';
import { retrieve, invalidateCorpusCache } from '../../src/modules/knowledge/retrieval.service';
import { seedKnowledgeBase } from '../../src/modules/knowledge/seed';

// Embeddings are disabled in the test environment, so this exercises the
// lexical half of the hybrid and the graceful degradation path with it.
describe('retrieval over the seeded knowledge base', () => {
  beforeEach(async () => {
    invalidateCorpusCache();
    await seedKnowledgeBase();
  });

  it('indexes every source document', async () => {
    const count = await KnowledgeChunk.countDocuments();
    expect(count).toBeGreaterThan(10);

    const docs = await KnowledgeChunk.distinct('docId');
    expect(docs).toEqual(
      expect.arrayContaining(['billing', 'refunds', 'account-security', 'troubleshooting']),
    );
  });

  it('finds the refund policy for a refund question', async () => {
    const { citations, grounded } = await retrieve('can I get my money back after a renewal?');

    expect(grounded).toBe(true);
    expect(citations.some((c) => c.source === 'refunds.md')).toBe(true);
  });

  it('finds the right document for a pasted error code', async () => {
    const { citations, grounded } = await retrieve('E_QUOTA_EXCEEDED');

    expect(grounded).toBe(true);
    expect(citations[0]?.source).toBe('troubleshooting.md');
  });

  it('finds the 2fa section when asked about authenticator apps', async () => {
    const { citations } = await retrieve('how do I set up two factor authentication');
    expect(citations.some((c) => c.source === 'account-security.md')).toBe(true);
  });

  it('reports not grounded when the question is unrelated to the product', async () => {
    const { grounded, citations } = await retrieve('what is the best recipe for sourdough bread');

    expect(grounded).toBe(false);
    expect(citations).toHaveLength(0);
  });

  it('caps the number of citations at the configured top k', async () => {
    const { citations } = await retrieve('plan storage billing refund account sync export');
    expect(citations.length).toBeLessThanOrEqual(4);
  });

  it('returns snippets short enough to fit a prompt', async () => {
    const { citations } = await retrieve('how much does the team plan cost');
    for (const citation of citations) {
      expect(citation.snippet.length).toBeLessThanOrEqual(400);
    }
  });

  it('is idempotent, so re-seeding does not duplicate chunks', async () => {
    const before = await KnowledgeChunk.countDocuments();
    await seedKnowledgeBase();
    const after = await KnowledgeChunk.countDocuments();

    expect(after).toBe(before);
  });
});
