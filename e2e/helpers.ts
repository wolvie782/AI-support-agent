import type { Page } from '@playwright/test';

export const PASSWORD = 'correct-horse-9';

export function uniqueEmail(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`;
}

export async function signUp(page: Page, name = 'Ada Lovelace'): Promise<string> {
  const email = uniqueEmail('e2e');

  await page.goto('/signup');
  await page.getByLabel('Name').fill(name);
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await page.waitForURL('**/chat');

  return email;
}

/** Sends a question and waits for the streamed answer to finish. */
export async function ask(page: Page, question: string): Promise<void> {
  await page.getByLabel('Ask a question').fill(question);
  await page.getByRole('button', { name: 'Send message' }).click();

  // The stop button is only present while a response is streaming, so its
  // disappearance is the signal that generation finished.
  await page
    .getByRole('button', { name: 'Stop generating' })
    .waitFor({ state: 'detached', timeout: 30_000 });
}
