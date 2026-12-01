import type {
  AIProvider,
  ChatTurn,
  CompletionRequest,
  CompletionResult,
  CompletionUsage,
} from './provider';

/**
 * Answers from the retrieved reference material without calling anything.
 *
 * This is not a stub that returns lorem ipsum. It reads the same prompt the
 * real provider would and echoes back the most relevant sentences from the
 * references, so the retrieval layer, the citation chips and the streaming UI
 * can all be exercised and judged on their own. It is what runs when no API
 * key is configured, which is what lets a reviewer start the stack and have a
 * working product immediately, and it keeps the test suite deterministic and
 * off the network.
 */
export class MockProvider implements AIProvider {
  readonly name = 'mock';

  private answer(messages: ChatTurn[]): string {
    const system = messages.find((m) => m.role === 'system')?.content ?? '';
    const question = messages.at(-1)?.content ?? '';

    if (system.includes('No reference material matched')) {
      return "I don't have any documentation covering that, so I'd rather not guess. Would you like me to pass this to a member of the support team?";
    }

    // Anchored on the fence opener so only genuine reference blocks match.
    // A looser pattern also catches the instruction text above, which names
    // the delimiters and uses "[1]" as an example of how to cite, and that
    // text then leaks into the answer.
    const references = [...system.matchAll(/<<<reference\n\[(\d+)\][^\n]*\n([\s\S]*?)\n>>>/g)].map(
      (m) => ({
        index: Number(m[1]),
        body: (m[2] ?? '').trim(),
      }),
    );

    if (!references.length) {
      return 'I could not find anything in the documentation about that. Would you like me to hand this to a human?';
    }

    const queryTerms = new Set(
      question
        .toLowerCase()
        .replace(/[^a-z0-9\s_]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length > 3),
    );

    // Pick the sentences that actually overlap the question rather than the
    // first lines of the chunk, so the reply reads like an answer.
    const scored = references.flatMap((ref) =>
      ref.body
        .split(/(?<=[.!?])\s+/)
        .map((sentence) => ({
          ref: ref.index,
          sentence: sentence.replace(/\s+/g, ' ').trim(),
          score: sentence
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => queryTerms.has(w.replace(/[^a-z0-9_]/g, ''))).length,
        }))
        .filter((s) => s.sentence.length > 30),
    );

    const best = scored.sort((a, b) => b.score - a.score).slice(0, 2);
    const chosen = best.some((b) => b.score > 0) ? best : scored.slice(0, 1);

    if (!chosen.length) {
      return 'I found related documentation but nothing that answers this directly. Shall I pass it to a human?';
    }

    const cited = [...new Set(chosen.map((c) => `[${c.ref}]`))].join('');
    return `${chosen.map((c) => c.sentence).join(' ')} ${cited}`;
  }

  private usage(content: string, messages: ChatTurn[]): CompletionUsage {
    // Roughly four characters per token, good enough to exercise the usage
    // plumbing end to end without pretending to be exact.
    const promptChars = messages.reduce((sum, m) => sum + m.content.length, 0);
    return {
      model: 'mock-support-agent',
      tokensIn: Math.ceil(promptChars / 4),
      tokensOut: Math.ceil(content.length / 4),
      costUsd: 0,
      finishReason: 'stop',
    };
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const content = this.answer(request.messages);
    return { content, ...this.usage(content, request.messages) };
  }

  async *stream(request: CompletionRequest): AsyncGenerator<string, CompletionUsage, undefined> {
    const content = this.answer(request.messages);
    const words = content.split(' ');

    for (let i = 0; i < words.length; i += 1) {
      if (request.signal?.aborted) break;
      // A small delay so the client's streaming, auto-scroll and stop button
      // behave as they would against a real model.
      await new Promise((resolve) => setTimeout(resolve, 12));
      yield i === 0 ? words[i]! : ` ${words[i]!}`;
    }

    return this.usage(content, request.messages);
  }
}
