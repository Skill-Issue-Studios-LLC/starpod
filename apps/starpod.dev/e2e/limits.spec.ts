import { readJson, updateJson } from '../src/server/platform/fake/files';
import { expect, hydrated, signIn, test } from './fixture';

type FakeHosting = { projects: Record<string, string>; deployments: Record<string, { projectId: string; createdAt: number }> };

/** Keeps the show's builds on the fake host building, however slow the run: it marks them ready a few seconds in. */
function holdBuilding(slug: string) {
  const projectId = readJson<FakeHosting>('.data/fake-hosting.json', { projects: {}, deployments: {} }).projects[slug];
  expect(projectId).toBeTruthy();
  updateJson<FakeHosting>('.data/fake-hosting.json', { projects: {}, deployments: {} }, (state) => ({
    ...state,
    deployments: Object.fromEntries(
      Object.entries(state.deployments).map(([id, d]) => [id, d.projectId === projectId ? { ...d, createdAt: Date.now() + 60 * 60_000 } : d])
    )
  }));
}

test('a show previews one at a time, and a third trial show is refused', async ({ page, feedUrl }) => {
  const stamp = Date.now();
  await signIn(page, `limits-${stamp}@example.com`);

  // Two trial shows, each with its first preview building.
  const create = (slug: string) => page.request.post('/api/shows', { data: { url: feedUrl, slug } });
  const first = await create(`limits-a-${stamp}`);
  expect(first.status()).toBe(201);
  const { id } = (await first.json()) as { id: string };
  holdBuilding(`limits-a-${stamp}`);

  // Another preview of the same show waits for the one building.
  const again = await page.request.post(`/api/shows/${id}/preview`, { data: {} });
  expect(again.status()).toBe(429);
  expect(again.headers()['retry-after']).toBe('30');
  expect(((await again.json()) as { error: string }).error).toContain('still building');

  expect((await create(`limits-b-${stamp}`)).status()).toBe(201);

  // The third is refused where it's asked for, in words.
  await page.goto('/app/new');
  await hydrated(page);
  await page.getByLabel('Paste your podcast’s RSS feed').fill(feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await page.getByLabel('Your site’s address').fill(`limits-c-${stamp}`);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page.getByText('You can have 2 trial shows. Subscribe one to add another.')).toBeVisible();
  await expect(page).toHaveURL(/\/app\/new$/);
});
