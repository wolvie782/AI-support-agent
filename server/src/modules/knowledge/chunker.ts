export interface Chunk {
  section: string;
  content: string;
}

const TARGET_CHARS = 700;
const OVERLAP_CHARS = 120;

/**
 * Splits on markdown headings first, so a chunk is a coherent topic rather
 * than an arbitrary window. Only sections longer than the target are split
 * further, and those splits carry a small overlap so an answer that straddles
 * the boundary is not cut in half.
 */
export function chunkMarkdown(markdown: string): Chunk[] {
  const lines = markdown.split('\n');
  const sections: { heading: string; body: string[] }[] = [];
  let current: { heading: string; body: string[] } = { heading: '', body: [] };

  for (const line of lines) {
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      if (current.body.join('').trim()) sections.push(current);
      current = { heading: heading[2]!.trim(), body: [] };
    } else {
      current.body.push(line);
    }
  }
  if (current.body.join('').trim()) sections.push(current);

  return sections.flatMap(({ heading, body }) => {
    const text = body
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (!text) return [];

    return splitLongText(text).map((content) => ({
      section: heading,
      // The heading travels with the body so a chunk read on its own still
      // says what it is about, which matters once it is quoted into a prompt.
      content: heading ? `${heading}\n\n${content}` : content,
    }));
  });
}

function splitLongText(text: string): string[] {
  if (text.length <= TARGET_CHARS) return [text];

  const paragraphs = text.split(/\n\n+/);
  const out: string[] = [];
  let buffer = '';

  for (const paragraph of paragraphs) {
    if (buffer && buffer.length + paragraph.length + 2 > TARGET_CHARS) {
      out.push(buffer.trim());
      const tail = buffer.slice(-OVERLAP_CHARS);
      buffer = `${tail.slice(tail.indexOf(' ') + 1)}\n\n${paragraph}`;
    } else {
      buffer = buffer ? `${buffer}\n\n${paragraph}` : paragraph;
    }
  }

  if (buffer.trim()) out.push(buffer.trim());

  // A single paragraph over the target is left intact rather than cut
  // mid-sentence; the model handles a slightly long chunk better than a
  // truncated one.
  return out;
}

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'but',
  'by',
  'can',
  'do',
  'does',
  'for',
  'from',
  'has',
  'have',
  'how',
  'i',
  'if',
  'in',
  'is',
  'it',
  'me',
  'my',
  'of',
  'on',
  'or',
  'that',
  'the',
  'this',
  'to',
  'was',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'will',
  'with',
  'you',
  'your',
]);

/**
 * Folds regular English plurals onto their singular form. People ask about "a
 * refund" while the policy page says "refunds", and an exact-match index
 * scores that at zero.
 *
 * Deliberately limited to plurals rather than a full stemmer: aggressive
 * suffix stripping collapses words that mean different things, and the gain
 * over plural folding is small on this kind of corpus. Tokens carrying digits
 * or underscores are left alone so an error code like `E_QUOTA_EXCEEDED`
 * survives intact, which is exactly what the lexical half is there to match.
 */
function singularize(token: string): string {
  if (/[0-9_]/.test(token) || token.length <= 3) return token;

  if (token.endsWith('ies') && token.length > 4) return `${token.slice(0, -3)}y`;
  if (/(ch|sh|s|x|z)es$/.test(token)) return token.slice(0, -2);
  if (token.endsWith('s') && !/(ss|us|is)$/.test(token)) return token.slice(0, -1);

  return token;
}

/** Shared by indexing and querying, so both sides tokenise identically. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9_\s-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t))
    .map(singularize);
}
