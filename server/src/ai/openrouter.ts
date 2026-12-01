import { env } from '../config/env';
import { logger } from '../config/logger';
import { AppError } from '../utils/AppError';
import type { AIProvider, CompletionRequest, CompletionResult, CompletionUsage } from './provider';

const ENDPOINT = 'https://openrouter.ai/api/v1/chat/completions';

interface OpenRouterChoice {
  message?: { content?: string };
  delta?: { content?: string };
  finish_reason?: string | null;
}

interface OpenRouterPayload {
  choices?: OpenRouterChoice[];
  model?: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
  error?: { code?: number | string; message?: string };
}

/**
 * Opens after repeated upstream failures so a provider outage costs one failed
 * request rather than a full timeout on every message. Recovery is a single
 * trial request after the cool-off, rather than releasing all traffic at once.
 */
class CircuitBreaker {
  private failures = 0;
  private openedAt = 0;

  constructor(
    private readonly threshold = 5,
    private readonly cooldownMs = 30_000,
  ) {}

  get isOpen(): boolean {
    if (!this.openedAt) return false;
    if (Date.now() - this.openedAt > this.cooldownMs) {
      this.openedAt = 0;
      this.failures = 0;
      return false;
    }
    return true;
  }

  recordSuccess(): void {
    this.failures = 0;
    this.openedAt = 0;
  }

  recordFailure(): void {
    this.failures += 1;
    if (this.failures >= this.threshold) {
      this.openedAt = Date.now();
      logger.error({ failures: this.failures }, 'upstream circuit opened');
    }
  }
}

const breaker = new CircuitBreaker();

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class OpenRouterProvider implements AIProvider {
  readonly name = 'openrouter';

  private body(request: CompletionRequest, stream: boolean) {
    const [primary, ...fallbacks] = env.OPENROUTER_MODELS;

    return JSON.stringify({
      model: primary,
      // Free model ids are retired and rate limited without notice, so a
      // fallback list is sent rather than a single hardcoded id.
      ...(fallbacks.length ? { models: env.OPENROUTER_MODELS, route: 'fallback' } : {}),
      messages: request.messages,
      stream,
      temperature: 0.2,
      // Reasoning models stream their chain of thought as `delta.reasoning`
      // while `delta.content` stays empty, and that thinking is charged
      // against the same max_tokens budget as the answer. On a support prompt
      // carrying retrieved context, the reasoning alone exhausted the budget
      // and the reply came back empty. Asking for it to be excluded keeps the
      // budget for the answer, which is the only part anyone sees.
      reasoning: { exclude: true },
      // Generous because every model in the default list is free, and running
      // out mid-answer is far worse than an unused allowance.
      max_tokens: 2000,
    });
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
      // Attribution headers, required for the request to be ranked correctly
      // against the account.
      'HTTP-Referer': env.PUBLIC_APP_URL,
      'X-Title': env.APP_NAME,
    };
  }

  private async send(request: CompletionRequest, stream: boolean): Promise<Response> {
    if (breaker.isOpen) throw AppError.upstreamUnavailable();

    const timeout = AbortSignal.timeout(env.OPENROUTER_TIMEOUT_MS);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;

    let lastError: unknown;

    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const res = await fetch(ENDPOINT, {
          method: 'POST',
          headers: this.headers(),
          body: this.body(request, stream),
          signal,
        });

        // 429 and 5xx are worth another go; a 400 means the request itself is
        // wrong and retrying it just burns quota.
        if (res.status === 429 || res.status >= 500) {
          lastError = new Error(`upstream responded ${res.status}`);
          const retryAfter = Number(res.headers.get('retry-after'));
          const backoff =
            Number.isFinite(retryAfter) && retryAfter > 0
              ? retryAfter * 1000
              : 2 ** attempt * 500 + Math.random() * 250;
          await sleep(Math.min(backoff, 8_000));
          continue;
        }

        if (!res.ok) {
          const detail = await res.text().catch(() => '');
          logger.error({ status: res.status, detail: detail.slice(0, 500) }, 'upstream rejected');
          breaker.recordFailure();
          throw AppError.upstreamUnavailable();
        }

        breaker.recordSuccess();
        return res;
      } catch (err) {
        if (err instanceof AppError) throw err;
        // A caller-initiated abort is not a provider failure.
        if (request.signal?.aborted) throw err;
        lastError = err;
      }
    }

    breaker.recordFailure();
    logger.error({ err: lastError }, 'upstream unreachable after retries');
    throw AppError.upstreamUnavailable();
  }

  private usageFrom(payload: OpenRouterPayload, fallbackModel: string): CompletionUsage {
    return {
      model: payload.model ?? fallbackModel,
      tokensIn: payload.usage?.prompt_tokens ?? null,
      tokensOut: payload.usage?.completion_tokens ?? null,
      costUsd: payload.usage?.cost ?? null,
      finishReason: payload.choices?.[0]?.finish_reason ?? 'stop',
    };
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const res = await this.send(request, false);
    const payload = (await res.json()) as OpenRouterPayload;

    if (payload.error) {
      logger.error({ error: payload.error }, 'upstream returned an error payload');
      throw AppError.upstreamUnavailable();
    }

    const content = payload.choices?.[0]?.message?.content?.trim();
    if (!content) throw AppError.upstreamUnavailable('The assistant returned an empty response.');

    return { content, ...this.usageFrom(payload, env.OPENROUTER_MODELS[0] ?? 'unknown') };
  }

  async *stream(request: CompletionRequest): AsyncGenerator<string, CompletionUsage, undefined> {
    const res = await this.send(request, true);
    const body = res.body;
    if (!body) throw AppError.upstreamUnavailable();

    const reader = body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    let produced = 0;
    let usage: CompletionUsage = {
      model: env.OPENROUTER_MODELS[0] ?? 'unknown',
      tokensIn: null,
      tokensOut: null,
      costUsd: null,
      finishReason: 'stop',
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += value;
        const lines = buffer.split('\n');
        // The last element may be a partial line split across chunks.
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;

          // Keepalive comments such as ": OPENROUTER PROCESSING" arrive on the
          // same stream. Handing one to JSON.parse throws and kills the
          // response mid-answer.
          if (line.startsWith(':')) continue;
          if (!line.startsWith('data:')) continue;

          const data = line.slice(5).trim();
          if (data === '[DONE]') continue;

          let payload: OpenRouterPayload;
          try {
            payload = JSON.parse(data) as OpenRouterPayload;
          } catch {
            logger.warn({ data: data.slice(0, 200) }, 'skipping unparseable stream chunk');
            continue;
          }

          // Errors mid-stream arrive as an ordinary chunk while the HTTP
          // status stays 200, so checking res.ok alone silently truncates the
          // answer and reports success.
          if (payload.error) {
            logger.error({ error: payload.error }, 'upstream error mid-stream');
            throw AppError.upstreamUnavailable();
          }

          if (payload.usage || payload.model) usage = this.usageFrom(payload, usage.model);

          const delta = payload.choices?.[0]?.delta?.content;
          if (delta) {
            produced += delta.length;
            yield delta;
          }
        }
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }

    // A stream that ends having emitted nothing is a failure, but it arrives
    // looking like success: HTTP 200, well-formed frames, a clean close. Left
    // unchecked the caller saves no message and the user is simply left
    // staring at an empty bubble with no error anywhere. `length` here means
    // the budget ran out before any answer was produced.
    if (produced === 0) {
      logger.error(
        { model: usage.model, finishReason: usage.finishReason },
        'upstream stream closed without producing any content',
      );
      throw AppError.upstreamUnavailable(
        'The assistant did not return an answer. Please try again.',
      );
    }

    return usage;
  }
}
