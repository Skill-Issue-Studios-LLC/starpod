import type { Page } from '@playwright/test';

import { featured, guests } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

test.skip(
  Boolean(process.env.E2E_DEV),
  'only astro build writes the transcript index'
);

/** Open the palette away from any player, recording what it reads. */
async function openPalette(page: Page) {
  const read: Array<string> = [];
  page.on('request', (request) => {
    const { pathname } = new URL(request.url());
    if (/^\/(transcript-index|api\/cues)\//.test(pathname)) {
      read.push(pathname);
    }
  });
  await page.goto('/about');
  await page.waitForSelector(
    'astro-island[component-url*="SearchDialog"]:not([ssr])',
    { state: 'attached' }
  );
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByRole('option').first()).toBeVisible();
  return { read, input: page.getByPlaceholder('Search episodes') };
}

const playhead = (page: Page) =>
  page.evaluate(
    () =>
      document.querySelector<HTMLVideoElement>('video.starpod-media')
        ?.currentTime ?? -1
  );
const actions = (page: Page) => page.locator('.stage-actions');
/** CI's Firefox can't play an episode's audio: player.spec.ts says why. */
const noAudioOutput = (browserName: string) =>
  browserName === 'firefox' && !!process.env.CI;

/** Search for the first timer's line at 0:30 and choose it. */
async function chooseLine(page: Page) {
  await page.keyboard.press('ControlOrMeta+k');
  await page.getByPlaceholder('Search episodes').fill('hosting glad');
  await expect(said(page).getByRole('option')).toHaveCount(1);
  await said(page).getByRole('option').click();
  await expect(page).toHaveURL(
    (url) => url.pathname + url.search === `${featured.firstTimer.path}?t=30`
  );
  await expect(page.getByRole('dialog')).toBeHidden();
}

/** The page waits at 0:30, on the line said then, and Play starts there. */
async function playsFromLine(page: Page) {
  const play = actions(page).getByRole('button', { name: 'Play from 0:30' });
  await expect(play).toBeVisible();
  await expect(page.locator('.script-line[data-d="0"]')).toContainText(
    'Glad to be hosting this one.'
  );
  await play.click();
  await expect(
    actions(page).getByRole('button', { name: 'Pause episode' })
  ).toBeVisible();
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeGreaterThan(30);
  expect(await playhead(page)).toBeLessThan(45);
}

const said = (page: Page) =>
  page.getByRole('group', { name: 'Said in episodes' });

test('finds what was said, and opens the episode at that moment', async ({
  page
}) => {
  const { read, input } = await openPalette(page);
  expect(read).toEqual([]);

  // Words only the transcript has, in the middle of a line.
  await input.fill('hosting glad');
  const row = said(page).getByRole('option');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText(featured.firstTimer.title);
  await expect(row).toContainText(
    `0:30 ${guests.jordan.name}: Glad to be hosting this one.`
  );
  await expect(row.locator('mark')).toHaveText(['Glad', 'hosting']);
  await expect(row).toHaveAttribute('href', `${featured.firstTimer.path}?t=30`);

  // The index named the one episode to read.
  expect(read.filter((path) => path.startsWith('/api/cues/'))).toEqual([
    `/api/cues/${featured.firstTimer.slug}.json`
  ]);

  await row.click();
  await expect(page).toHaveURL(
    (url) => url.pathname === featured.firstTimer.path
  );
  await expect(page.getByRole('dialog')).toBeHidden();
});

test('a chosen line plays from there, on a first visit', async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await openPalette(page);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  await chooseLine(page);
  await playsFromLine(page);

  // Its address does the same in a tab of its own.
  const tab = await page.context().newPage();
  await tab.goto(page.url());
  await playsFromLine(tab);
});

test('a chosen line plays from there while another episode plays', async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await page.goto(featured.feedOnly.path);
  const key = `starpod:pos:${featured.firstTimer.guid}`;
  await page.evaluate((name) => localStorage.setItem(name, '200'), key);
  const saved = () => page.evaluate((name) => localStorage.getItem(name), key);

  await actions(page).getByRole('button', { name: 'Play episode' }).click();
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeGreaterThan(1);
  await chooseLine(page);

  // The other episode plays on, and this one's saved place stays, until Play.
  await expect(
    actions(page).getByRole('button', { name: 'Resume at 3:20 instead' })
  ).toBeVisible();
  const before = await playhead(page);
  await expect.poll(() => playhead(page)).toBeGreaterThan(before);
  expect(before).toBeLessThan(30);
  expect(await saved()).toBe('200');

  await playsFromLine(page);
  await expect.poll(saved, { timeout: 15_000 }).toMatch(/^[34]\d$/);
});

test('matches at word starts, as the rest of search does', async ({ page }) => {
  const { input } = await openPalette(page);
  await input.fill('captio');
  await expect(said(page).getByRole('option')).toHaveAttribute(
    'href',
    `${featured.sections.path}?t=0`
  );
  await input.fill('aption');
  await expect(page.getByText('Nothing found')).toBeVisible();
});

test('says so when most episodes say a word, and reads none of them', async ({
  page
}) => {
  const { read, input } = await openPalette(page);
  await input.fill('conversation');
  await expect(said(page)).toContainText(
    'Most episodes say “conversation”. Add another word to narrow it down.'
  );
  await expect(said(page).getByRole('option')).toHaveCount(0);
  expect(read.filter((path) => path.startsWith('/api/cues/'))).toEqual([]);

  // A second word narrows it.
  await input.fill('conversation line 600');
  await expect(said(page).getByRole('option')).toHaveCount(1);
  await expect(said(page)).toContainText(featured.longTranscript.title);
});

test('searches everything else when the index is missing', async ({ page }) => {
  await page.route('**/transcript-index/*', (route) =>
    route.fulfill({ status: 404, body: '' })
  );
  const { input } = await openPalette(page);
  await input.fill('css');
  await expect(page.getByRole('option').first()).toContainText(/css/i);
  await input.fill('zzyzx');
  await expect(page.getByRole('listbox')).toHaveText(
    'The transcripts couldn’t be searched just now. Try your search again in a moment.'
  );
});

test('says so when the show notes can’t be searched, and searches them once they can', async ({
  page
}) => {
  await page.route('**/pagefind/pagefind-entry.json*', (route) =>
    route.fulfill({ status: 503, body: '' })
  );
  const { input } = await openPalette(page);
  await input.fill('zzyzx');
  await expect(page.getByRole('listbox')).toHaveText(
    'The show notes couldn’t be searched just now. Try your search again in a moment.'
  );
  await page.unroute('**/pagefind/pagefind-entry.json*');
  // Only in the show notes.
  await input.fill('formatting');
  await expect(
    page.getByRole('group', { name: 'In show notes' }).getByRole('option').first()
  ).toContainText(/formatting/i);
});
