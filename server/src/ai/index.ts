import { env, hasUpstreamModel } from '../config/env';
import { logger } from '../config/logger';
import { MockProvider } from './mock';
import { OpenRouterProvider } from './openrouter';
import type { AIProvider } from './provider';

let provider: AIProvider | null = null;

/**
 * Falls back to the mock rather than failing to start when no key is set, so
 * the product is usable on a fresh clone. The choice is logged because silently
 * serving mock answers in production would be worse than not starting at all.
 */
export function getProvider(): AIProvider {
  if (provider) return provider;

  if (hasUpstreamModel) {
    logger.info({ models: env.OPENROUTER_MODELS }, 'using openrouter provider');
    provider = new OpenRouterProvider();
  } else {
    logger.warn('no OPENROUTER_API_KEY set, answering with the built-in mock provider');
    provider = new MockProvider();
  }

  return provider;
}

/** Test seam, so a suite can force a specific implementation. */
export function setProviderForTests(next: AIProvider | null): void {
  provider = next;
}

export type { AIProvider } from './provider';
