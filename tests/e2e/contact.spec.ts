import type { Page } from '@playwright/test';

import { expect, test } from './fixture';

// Every submission is answered here; none reaches the API.
async function open(page: Page, answer: { status: number; json: unknown }) {
  const sent: Array<string> = [];
  await page.route('**/api/contact', (route) => {
    sent.push(route.request().postData() ?? '');
    return route.fulfill(answer);
  });
  await page.goto('/contact');
  await expect(
    page.locator('astro-island[component-url*="ContactForm"]')
  ).not.toHaveAttribute('ssr');
  return sent;
}

async function fill(page: Page, message: string) {
  await page.getByLabel('Name').fill('Test Person');
  await page.getByLabel('Email').fill('test@example.com');
  await page.getByLabel('Message').fill(message);
}
const send = (page: Page) => page.getByRole('button', { name: 'Send message' });

test('a sent message says so, and takes the focus', async ({ page }) => {
  await open(page, { status: 200, json: { message: 'Thanks!' } });
  await fill(page, 'Hello!');
  await send(page).press('Enter');
  const sent = page.getByRole('status').filter({ hasText: 'Message sent' });
  await expect(sent).toBeVisible();
  await expect(sent).toBeFocused();
});

test('a failure is named as one, and keeps the message and the place', async ({ page }) => {
  await open(page, { status: 502, json: { error: { message: 'It could not be delivered' } } });
  await fill(page, 'Hello!');
  await send(page).press('Enter');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Message not sent');
  await expect(alert).toContainText('It could not be delivered');
  await expect(alert.locator('svg')).toBeVisible();
  await expect(page.getByLabel('Message')).toHaveValue('Hello!');
  await expect(send(page)).toBeFocused();
});

test('a server that never answers is given up on, and the message can be sent again', async ({
  page
}) => {
  await page.addInitScript(() => {
    const timeout = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => timeout(ms / 50);
  });
  const sent = await open(page, { status: 200, json: { message: 'Thanks!' } });
  await page.route('**/api/contact', () => new Promise(() => {}), { times: 1 });
  await fill(page, 'Hello!');
  await send(page).press('Enter');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Sending timed out');
  await expect(alert).not.toContainText('not sent');
  await expect(page.getByLabel('Name')).toHaveValue('Test Person');
  await expect(page.getByLabel('Email')).toHaveValue('test@example.com');
  await expect(page.getByLabel('Message')).toHaveValue('Hello!');
  await expect(send(page)).toBeFocused();

  await send(page).press('Enter');
  await expect(page.getByText('Message sent')).toBeVisible();
  expect(sent).toHaveLength(1);
});

test('a delivery the server could not confirm is not called unsent', async ({ page }) => {
  await open(page, { status: 504, json: { error: { message: 'It may not have arrived' } } });
  await fill(page, 'Hello!');
  await send(page).press('Enter');
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('Sending timed out');
  await expect(alert).not.toContainText('not sent');
  await expect(page.getByLabel('Message')).toHaveValue('Hello!');
});

test('a message of only spaces is not sent', async ({ page }) => {
  const sent = await open(page, { status: 200, json: { message: 'Thanks!' } });
  await fill(page, '  \n ');
  await send(page).click();
  await expect(page.getByLabel('Message')).toBeFocused();
  expect(
    await page.getByLabel('Message').evaluate((el: HTMLTextAreaElement) => el.validity.valid)
  ).toBe(false);
  expect(sent).toEqual([]);

  await page.getByLabel('Message').fill('Hello!');
  await send(page).click();
  await expect(page.getByText('Message sent')).toBeVisible();
  expect(sent).toHaveLength(1);
});

test('the send button keeps its focus, and sends once, while sending', async ({ page }) => {
  const sent = await open(page, { status: 200, json: { message: 'Thanks!' } });
  // Hold the answer until the button has been tried again.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/contact', async (route) => {
    await held;
    return route.fallback();
  });
  await fill(page, 'Hello!');
  await send(page).press('Enter');
  const sending = page.getByRole('button', { name: 'Sending…' });
  await expect(sending).toBeFocused();
  await expect(sending).toBeDisabled();
  await page.keyboard.press('Enter');
  answer();
  await expect(page.getByText('Message sent')).toBeVisible();
  expect(sent).toHaveLength(1);
});

test('a message over the limit is not sent, and says how long it is', async ({ page }) => {
  const sent = await open(page, { status: 200, json: { message: 'Thanks!' } });
  await fill(page, 'a'.repeat(4001));
  await send(page).click();
  const message = page.getByLabel('Message');
  await expect(message).toBeFocused();
  expect(
    await message.evaluate((el: HTMLTextAreaElement) => el.validationMessage)
  ).toBe('Keep your message to 4,000 characters. It is 4,001.');
  expect(sent).toEqual([]);

  await message.fill('a'.repeat(4000));
  await send(page).click();
  await expect(page.getByText('Message sent')).toBeVisible();
  expect(sent).toHaveLength(1);
});
