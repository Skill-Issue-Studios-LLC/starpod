import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createShow, expect, shot, test } from './fixture';

test('an owner sends contact messages to a webhook, and back to their email', async ({ page, feedUrl }) => {
  const got: unknown[] = [];
  const hook = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      if (request.url === '/hook') got.push(JSON.parse(body));
      response.writeHead(request.url === '/hook' ? 200 : 404).end();
    });
  });
  await new Promise<void>((resolve) => hook.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(hook.address() as AddressInfo).port}`;
  try {
    const email = `contact-${Date.now()}@example.com`;
    await createShow(page, feedUrl, email);
    const section = page.getByRole('region', { name: 'Contact form' });
    await expect(section.getByRole('status')).toHaveText(`We email messages to ${email}, up to 10 a day.`);
    await shot(page, 'contact-email', section);

    const address = section.getByLabel('Send them to a webhook instead');
    const use = section.getByRole('button', { name: 'Test and use it' });
    await expect(use).toBeDisabled();
    await address.fill(`${origin}/gone`);
    await use.click();
    await expect(section.getByText('It answered with an error (404).')).toBeVisible();
    await shot(page, 'contact-failed', section);

    await address.fill(`${origin}/hook`);
    await use.click();
    await expect(section.getByRole('status')).toContainText('Messages go to your webhook.');
    expect(got).toEqual([expect.objectContaining({ name: 'Starpod', message: expect.stringContaining('This is a test.') })]);

    await page.reload();
    await expect(address).toHaveValue(`${origin}/hook`);
    await shot(page, 'contact-webhook', section);
    await section.getByRole('button', { name: 'Email me instead' }).click();
    await expect(section.getByRole('status')).toContainText('We email messages to');
    await expect(address).toHaveValue('');
  } finally {
    hook.closeAllConnections();
    hook.close();
  }
});
