import { updateJson } from '../src/server/platform/fake/files';
import { expect, hydrated, signIn, test } from './fixture';

test('staff connect a repo to a show and disconnect it; nobody else sees the section', async ({ page, feedUrl }) => {
  const stamp = Date.now();
  const create = async (slug: string) => {
    const response = await page.request.post('/api/shows', { data: { url: feedUrl, slug } });
    expect(response.status()).toBe(201);
    await page.goto(`/app/${slug}`);
    await hydrated(page);
    return ((await response.json()) as { id: string }).id;
  };

  await signIn(page, `host-${stamp}@example.com`);
  const theirs = await create(`code-host-${stamp}`);
  await expect(page.locator('#plan')).toBeVisible();
  await expect(page.locator('#code')).toHaveCount(0);
  const refused = await page.request.put(`/api/shows/${theirs}/code`, { data: { repo: 'ada/site', branch: 'main' } });
  expect(refused.status()).toBe(403);

  // playwright.config.ts names this address in STAFF_EMAILS. An earlier run
  // may have left it a link that is spent.
  const staff = 'staff@example.com';
  updateJson<Record<string, string>>('.data/mail.json', {}, ({ [staff]: _spent, ...mail }) => mail);
  await page.context().clearCookies();
  await signIn(page, staff);
  await create(`code-staff-${stamp}`);
  const section = page.getByRole('region', { name: 'Code' });
  await expect(page.getByRole('navigation', { name: 'Settings sections' }).getByRole('link', { name: 'Code' })).toBeVisible();

  await section.getByLabel('GitHub repo').fill('ada/missing');
  await section.getByRole('button', { name: 'Connect' }).click();
  await expect(section.getByRole('status')).toContainText('no public repo ada/missing');

  await section.getByLabel('GitHub repo').fill('ada/site');
  await section.getByLabel('Branch').fill('pages');
  await section.getByRole('button', { name: 'Connect' }).click();
  await expect(section.getByRole('status')).toContainText(/Connected at commit [0-9a-f]{7}\./);
  await expect(section.getByRole('button', { name: 'Save' })).toBeDisabled();
  if (process.env.SHOTS) await section.screenshot({ path: `${process.env.SHOTS}/code-section.png` });

  await page.reload();
  await hydrated(page);
  await expect(section.getByLabel('GitHub repo')).toHaveValue('ada/site');
  await expect(section.getByLabel('Branch')).toHaveValue('pages');
  await section.getByRole('button', { name: 'Disconnect' }).click();
  await expect(section.getByRole('status')).toContainText('Disconnected.');

  await page.reload();
  await hydrated(page);
  await expect(section.getByLabel('GitHub repo')).toHaveValue('');
  await expect(section.getByRole('button', { name: 'Disconnect' })).toHaveCount(0);
});
