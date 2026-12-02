import { KnowledgeChunk } from '../../db/models/KnowledgeChunk';

export type SmallTalkKind = 'greeting' | 'thanks' | 'farewell' | 'capabilities';

/**
 * Openers, courtesies and "what can you do" are not knowledge questions, and
 * answering them from the knowledge base is the wrong move: retrieval finds
 * nothing, the agent reports that it has no documentation covering it, and
 * offers to fetch a human. The first thing most people type is "hi", so the
 * very first impression of the product is a refusal.
 *
 * These are answered directly instead. No retrieval, no model call, so they
 * are instant, free, and never spend the daily quota.
 */
const PATTERNS: { kind: SmallTalkKind; re: RegExp }[] = [
  {
    kind: 'capabilities',
    // Spelled out rather than matched with a loose window. A pattern like
    // /^how\b.{0,40}\bworks?\b/ also swallows "How do refunds work?", which
    // is a product question and the single most common thing anyone asks.
    re: /^(what can you (do|help)|what do you do|what are you|who are you|how can you help|what can i ask)\b/i,
  },
  {
    kind: 'thanks',
    re: /^(thanks|thank you|thankyou|ty|cheers|appreciated?|nice one|perfect|great)\b/i,
  },
  {
    kind: 'farewell',
    re: /^(bye|goodbye|good ?bye|see ya|see you|that'?s all|that is all|nothing else|no thanks|all good)\b/i,
  },
  {
    kind: 'greeting',
    re: /^(hi+|hey+|hello+|yo|hiya|howdy|sup|greetings|good (morning|afternoon|evening|day))\b/i,
  },
];

/** Words that carry no question on their own, so what is left after a greeting. */
const FILLER =
  /\b(there|again|all|everyone|team|mate|buddy|friend|so|very|really|much|lots?|loads|just|quick|a|an|the|please|pls|ok|okay)\b/gi;

/**
 * Only fires when the message is *nothing but* small talk.
 *
 * "hi" is a greeting. "hi, how do I get a refund?" is a refund question that
 * happens to open politely, and treating it as a greeting would drop the part
 * the customer actually cares about.
 */
export function detectSmallTalk(message: string): SmallTalkKind | null {
  const text = message.trim();
  if (!text || text.length > 80) return null;

  // Checked first: it opens with "how", which the capabilities pattern also
  // looks at, but it is courtesy rather than a question about the assistant.
  if (/^how (are| {2}return null;|u)\b/i.test(text)) return 'greeting';

  for (const { kind, re } of PATTERNS) {
    const match = re.exec(text);
    if (!match) continue;

    const remainder = text
      .slice(match[0].length)
      .replace(FILLER, ' ')
      .replace(/[^a-z0-9]/gi, ' ')
      .trim();

    // Anything substantial left means it was a question with a polite opener.
    if (remainder.length > 3) return null;
    return kind;
  }

  // "how are you" does not start with a greeting word but is still courtesy.
  if (/^how (are|r) (you|u)\b/i.test(text)) return 'greeting';

  return null;
}

/**
 * Topics are read from the seeded corpus rather than hardcoded, so the list
 * cannot promise something the agent has no documentation for, and it grows
 * on its own when a document is added.
 */
async function topics(): Promise<string[]> {
  const titles = await KnowledgeChunk.distinct('title');
  return titles.filter(Boolean).sort();
}

export async function answerSmallTalk(kind: SmallTalkKind, name?: string): Promise<string> {
  if (kind === 'thanks') {
    return "You're welcome. Anything else I can help with?";
  }

  if (kind === 'farewell') {
    return 'Happy to help. Come back any time if something else comes up.';
  }

  const available = await topics();
  const list = available.length
    ? available.map((t) => `- ${t}`).join('\n')
    : '- General questions about your account';

  const opener =
    kind === 'capabilities'
      ? "I'm the Northwind Cloud support assistant."
      : `Hello${name ? ` ${name}` : ''}. I'm the Northwind Cloud support assistant.`;

  return [
    opener,
    '',
    'I can answer questions about:',
    list,
    '',
    'I answer from our documentation and show you the exact source, and if I cannot find something I will pass you to a human rather than guess.',
    '',
    'What can I help you with?',
  ].join('\n');
}
