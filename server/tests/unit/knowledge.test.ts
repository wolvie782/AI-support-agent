import { describe, expect, it } from 'vitest';
import { chunkMarkdown, tokenize } from '../../src/modules/knowledge/chunker';
import { Bm25Index, cosineSimilarity } from '../../src/modules/knowledge/lexical';

describe('chunker', () => {
  it('splits on headings and keeps the heading with the body', () => {
    const chunks = chunkMarkdown(
      '# Doc\n\n## Refunds\n\nWe refund within 14 days.\n\n## Billing\n\nCharged monthly.',
    );

    const refunds = chunks.find((c) => c.section === 'Refunds');
    expect(refunds?.content).toContain('Refunds');
    expect(refunds?.content).toContain('14 days');
    expect(refunds?.content).not.toContain('Charged monthly');
  });

  it('drops sections that are only whitespace', () => {
    const chunks = chunkMarkdown('# Title\n\n## Empty\n\n\n## Real\n\nContent here.');
    expect(chunks.every((c) => c.content.trim().length > 0)).toBe(true);
    expect(chunks.some((c) => c.section === 'Empty')).toBe(false);
  });

  it('splits a long section into several overlapping chunks', () => {
    const paragraph = 'Northwind stores files in your chosen region. '.repeat(12);
    const chunks = chunkMarkdown(`## Storage\n\n${paragraph}\n\n${paragraph}\n\n${paragraph}`);

    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.section === 'Storage')).toBe(true);
  });

  it('leaves a short document as a single chunk', () => {
    const chunks = chunkMarkdown('## Hours\n\nWe are open weekdays.');
    expect(chunks).toHaveLength(1);
  });
});

describe('tokenize', () => {
  it('lowercases and strips punctuation', () => {
    expect(tokenize('Refunds, within 14 days!')).toEqual(['refund', 'within', '14', 'day']);
  });

  it('folds plurals so "refund" matches a page that says "refunds"', () => {
    expect(tokenize('refund')).toEqual(tokenize('refunds'));
    expect(tokenize('policy')).toEqual(tokenize('policies'));
    expect(tokenize('class')).toEqual(tokenize('classes'));
  });

  it('leaves words that merely end in s alone', () => {
    expect(tokenize('status access')).toEqual(['status', 'access']);
  });

  it('removes stop words that carry no signal', () => {
    expect(tokenize('how do I cancel the plan')).toEqual(['cancel', 'plan']);
  });

  it('keeps error codes intact, which is the point of the lexical index', () => {
    expect(tokenize('I keep seeing E_QUOTA_EXCEEDED')).toContain('e_quota_exceeded');
  });
});

describe('bm25', () => {
  const index = new Bm25Index([
    { id: 'refund', tokens: tokenize('refunds are issued within 14 days to the original card') },
    { id: 'billing', tokens: tokenize('plans are charged monthly on the same calendar day') },
    {
      id: 'errors',
      tokens: tokenize('E_QUOTA_EXCEEDED means the workspace is over its storage limit'),
    },
  ]);

  it('ranks the matching document first', () => {
    const scores = index.score('how do I get a refund');
    const best = [...scores.entries()].sort((a, b) => b[1] - a[1])[0];
    expect(best?.[0]).toBe('refund');
  });

  it('matches a pasted error code exactly', () => {
    const scores = index.score('E_QUOTA_EXCEEDED');
    const best = [...scores.entries()].sort((a, b) => b[1] - a[1])[0];
    expect(best?.[0]).toBe('errors');
  });

  it('returns nothing for a query with no overlap', () => {
    expect(index.score('kangaroo trampoline').size).toBe(0);
  });

  it('never returns a negative score for a common term', () => {
    const common = new Bm25Index([
      { id: 'a', tokens: ['storage', 'limit'] },
      { id: 'b', tokens: ['storage', 'plan'] },
    ]);
    for (const score of common.score('storage').values()) {
      expect(score).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('cosineSimilarity', () => {
  it('scores identical vectors at 1', () => {
    expect(cosineSimilarity([1, 2, 3], [1, 2, 3])).toBeCloseTo(1);
  });

  it('scores orthogonal vectors at 0', () => {
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0);
  });

  it('returns 0 rather than throwing on a length mismatch', () => {
    expect(cosineSimilarity([1, 2, 3], [1, 2])).toBe(0);
  });

  it('returns 0 for a zero vector instead of dividing by zero', () => {
    expect(cosineSimilarity([0, 0], [1, 1])).toBe(0);
  });
});
