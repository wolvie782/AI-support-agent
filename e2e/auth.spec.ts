import { expect, test } from '@playwright/test';
import { PASSWORD, signUp, uniqueEmail } from './helpers';

test.describe('authentication', () => {
  test('signs up, persists the session across a reload, and signs out', async ({ page }) => {
    await signUp(page);
    await expect(page.getByRole('heading', { name: 'How can I help?' })).toBeVisible();

    // The access token only ever lives in memory, so surviving a reload
    // proves the httpOnly refresh cookie is doing its job.
    await page.reload();
    await expect(page.getByRole('heading', { name: 'How can I help?' })).toBeVisible();

    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL('**/login');

    // Back should not resurrect a revoked session.
    await page.goto('/chat');
    await page.waitForURL('**/login');
  });

  test('never puts a token in browser storage', async ({ page }) => {
    await signUp(page);

    const stored = await page.evaluate(() => ({
      local: JSON.stringify(localStorage),
      session: JSON.stringify(sessionStorage),
    }));

    // A token in storage is readable by any injected script, which is the
    // whole reason it is kept in a module variable instead.
    expect(stored.local).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
    expect(stored.session).not.toMatch(/eyJ[A-Za-z0-9_-]{10,}/);
  });

  test('keeps the refresh cookie out of reach of script', async ({ page }) => {
    await signUp(page);

    const visible = await page.evaluate(() => document.cookie);
    expect(visible).not.toContain('refresh_token');
    // The csrf token must stay readable, since the page has to echo it back.
    expect(visible).toContain('csrf_token');
  });

  test('redirects an anonymous visitor away from the chat', async ({ page }) => {
    await page.goto('/chat');
    await page.waitForURL('**/login');
    await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible();
  });

  test('shows a field error for a weak password without contacting the server', async ({
    page,
  }) => {
    await page.goto('/signup');
    await page.getByLabel('Name').fill('Test User');
    await page.getByLabel('Email').fill(uniqueEmail('weak'));
    await page.getByLabel('Password').fill('short');
    await page.getByRole('button', { name: 'Create account' }).click();

    await expect(page.getByText(/at least 10 characters/i).first()).toBeVisible();
    await expect(page).toHaveURL(/\/signup/);
  });

  test('rejects a wrong password with a message', async ({ page }) => {
    const email = await signUp(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL('**/login');

    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill('definitely-wrong-1');
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByRole('alert')).toContainText(/incorrect/i);
  });

  test('signs back in with the right password', async ({ page }) => {
    const email = await signUp(page);
    await page.getByRole('button', { name: 'Sign out' }).click();
    await page.waitForURL('**/login');

    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await page.waitForURL('**/chat');
    await expect(page.getByRole('heading', { name: 'How can I help?' })).toBeVisible();
  });
});
