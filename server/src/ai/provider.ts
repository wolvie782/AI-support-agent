export type TurnRole = 'system' | 'user' | 'assistant';

export interface ChatTurn {
  role: TurnRole;
  content: string;
}

export interface CompletionRequest {
  messages: ChatTurn[];
  signal?: AbortSignal | undefined;
}

export interface CompletionUsage {
  model: string;
  tokensIn: number | null;
  tokensOut: number | null;
  costUsd: number | null;
  finishReason: string;
}

export interface CompletionResult extends CompletionUsage {
  content: string;
}

/**
 * The seam between the app and whichever model is answering.
 *
 * It exists so the whole product runs without an upstream account: the mock
 * implementation satisfies the same contract, which keeps the test suite off
 * the network and lets a reviewer start the stack with no API key. It also
 * means swapping providers touches one file.
 *
 * `stream` yields text as it arrives and returns the usage totals, which only
 * appear on the final chunk.
 */
export interface AIProvider {
  readonly name: string;
  complete(request: CompletionRequest): Promise<CompletionResult>;
  stream(request: CompletionRequest): AsyncGenerator<string, CompletionUsage, undefined>;
}
