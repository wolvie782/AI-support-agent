import { defineConfig, devices } from '@playwright/test';

const BASE_URL = process.env.E2E_BASE_URL ?? 'http://localhost:5173';

/**
 * Run this against a server with no OPENROUTER_API_KEY set, so it answers
 * from the built-in mock.
 *
 * Pointed at a live model the suite takes a quarter of an hour instead of
 * thirty seconds, because the free tier rate limits and the client backs off
 * and retries, and it spends a day's quota doing it. Assertions on wording
 * also become assertions about whichever model answered, which says nothing
 * about whether the app works.
 */

export default defineConfig({
  testDir: './e2e',
  // Each spec signs up its own account, so specs are independent, but the
  // daily message quota is per user and the rate limiter is per process.
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : [['list']],
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
});
