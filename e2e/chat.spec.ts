import { expect, test } from '@playwright/test';
import { ask, signUp } from './helpers';

test.describe('chat', () => {
  test('answers a documented question with citations and keeps it after reload', async ({
    page,
  }) => {
    await signUp(page);
    await ask(page, 'How long do I have to ask for a refund?');

    await expect(page.getByText(/14 days/).first()).toBeVisible();

    // Citation chips are the visible proof the answer came from the
    // knowledge base rather than from the model's own memory.
    await expect(page.getByText('Sources')).toBeVisible();
    const chips = page.getByRole('button', { name: /^\[\d\]/ });
    await expect(chips.first()).toBeVisible();

    await chips.first().click();
    await expect(page.locator('blockquote')).toBeVisible();

    // The URL should now point at a real conversation, and the history must
    // survive a reload.
    await expect(page).toHaveURL(/\/chat\/[0-9a-f]{24}/);
    await page.reload();
    await expect(page.getByText(/14 days/).first()).toBeVisible();
  });

  test('refuses to guess when the documentation does not cover the question', async ({ page }) => {
    await signUp(page);
    await ask(page, 'What is the capital of Peru?');

    // Asserted on behaviour rather than wording. The mock and a live model
    // phrase a refusal differently, and an assertion tied to one of them
    // fails the moment an API key is present, which says nothing about
    // whether the app is correct.
    //
    // The load-bearing check is that it did not answer from the model's own
    // memory: Lima is the answer, and it must not appear.
    await expect(page.getByText(/lima/i)).toHaveCount(0);
    await expect(page.getByText('Sources')).toHaveCount(0);
    await expect(page.getByText(/human|support team|documentation/i).first()).toBeVisible();
  });

  test('starts a thread from a suggested question', async ({ page }) => {
    await signUp(page);

    await page.getByRole('button', { name: /two factor authentication/i }).click();
    await page
      .getByRole('button', { name: 'Stop generating' })
      .waitFor({ state: 'detached', timeout: 30_000 });

    await expect(page).toHaveURL(/\/chat\/[0-9a-f]{24}/);
    await expect(page.getByText('Sources')).toBeVisible();
  });

  test('will not send an empty message', async ({ page }) => {
    await signUp(page);

    await page.getByLabel('Ask a question').fill('   ');
    await expect(page.getByRole('button', { name: 'Send message' })).toBeDisabled();
  });

  test('records feedback on an answer', async ({ page }) => {
    await signUp(page);
    await ask(page, 'How long do I have to ask for a refund?');

    const thumbsUp = page.getByRole('button', { name: 'This answer was helpful' });
    await thumbsUp.click();
    await expect(thumbsUp).toHaveAttribute('aria-pressed', 'true');

    await page.reload();
    await expect(page.getByRole('button', { name: 'This answer was helpful' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('offers a human when the user asks for one', async ({ page }) => {
    await signUp(page);
    await ask(page, 'I want to talk to a real person about this');

    await expect(page.getByText(/passed this to a human/i)).toBeVisible();
  });
});

test.describe('conversations', () => {
  test('lists, renames and deletes a thread', async ({ page, isMobile }) => {
    await signUp(page);
    await ask(page, 'What does the Team plan cost?');

    if (isMobile) await page.getByRole('button', { name: 'Open menu' }).click();

    const nav = page.getByRole('navigation', { name: 'Conversation history' });
    const item = nav.getByRole('link').first();
    await expect(item).toBeVisible();

    await nav
      .getByRole('button', { name: /^Rename/ })
      .first()
      .click();
    await page.getByLabel('Title').fill('Pricing question');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(nav.getByText('Pricing question')).toBeVisible();

    await nav
      .getByRole('button', { name: /^Delete/ })
      .first()
      .click();

    // Scoped to the dialog: the sidebar's own "Delete <title>" button would
    // otherwise also match.
    const confirm = page.getByRole('dialog');
    await confirm.getByRole('button', { name: 'Delete', exact: true }).click();

    // Deleting the open thread navigates back to a fresh chat, and on mobile
    // that navigation also closes the drawer, so the sidebar has to be
    // reopened before its empty state can be asserted.
    await expect(page).toHaveURL(/\/chat$/);
    if (isMobile) await page.getByRole('button', { name: 'Open menu' }).click();

    await expect(page.getByText('Your conversations will appear here')).toBeVisible();
  });

  test('keeps two threads separate', async ({ page, isMobile }) => {
    await signUp(page);

    await ask(page, 'How do refunds work?');
    const firstUrl = page.url();

    if (isMobile) await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('button', { name: 'New conversation' }).click();
    await expect(page).toHaveURL(/\/chat$/);

    await ask(page, 'How do I export my data?');
    expect(page.url()).not.toBe(firstUrl);

    // The second thread must not contain the first thread's answer.
    await expect(page.getByText(/14 days/)).toHaveCount(0);
  });
});
