import type { Page } from '@playwright/test';

import { expect, hydrated, signIn, test } from './fixture';

// The people and sponsor pages, through the cast whiskey.fm has: a host who
// left halfway, a host who joined later after guest-hosting and guesting
// before, a host who missed an episode, and a sponsor on a run of episodes.
// The fixture feed has 70 episodes besides its trailer, numbered 1 to 70.

async function createShow(page: Page, feedUrl: string) {
  const slug = `people-${Date.now()}`;
  await signIn(page, `${slug}@example.com`);
  await expect(page).toHaveURL(/\/app\/new$/);
  await hydrated(page);
  await page.getByLabel('Your show’s name or link').fill(feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await page.getByLabel('Your site’s address').fill(slug);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`));
  await hydrated(page);
  return slug;
}

// SHOTS=<dir> saves a screenshot at each step, for looking at the pages.
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/people-${name}.png`, fullPage: true });
};
const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
const summary = (page: Page, name: string) => page.locator('#people li').filter({ hasText: name });
const list = (page: Page, label: string) => page.getByRole('group', { name: label, exact: true });

test('people and sponsors, with whiskey.fm’s edge cases', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const slug = await createShow(page, feedUrl);

  // The feed's hosts host every episode. Two items share a guid, so they count once.
  await expect(summary(page, 'AdaTheHost')).toContainText('Hosts now, 69 episodes');
  await expect(summary(page, 'Grace Byte')).toContainText('Hosts now, 69 episodes');

  // Grace left after episode 35: the run ends there. The newest episode's
  // own feed tags still name her as a host, as its published page will.
  await page.getByRole('link', { name: /Grace Byte/ }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}/people/grace-byte$`));
  // Newest first, after "Still hosting": index 35 is episode 35.
  await page.getByLabel('Until').selectOption({ index: 35 });
  await expect(list(page, 'Hosted')).toContainText('36 episodes');
  // And she can be taken off it, which the feed's tag then does not undo.
  await list(page, 'Hosted').getByRole('button', { name: /^Remove/ }).first().click();
  await expect(list(page, 'Hosted')).toContainText('35 episodes');
  await page.getByRole('link', { name: 'All people' }).click();
  await expect(summary(page, 'Grace Byte')).toContainText('Hosted 35 episodes');

  // Ada missed the newest episode.
  await page.getByRole('link', { name: /AdaTheHost/ }).click();
  await list(page, 'Hosted').getByRole('button', { name: /^Remove/ }).first().click();
  await expect(list(page, 'Hosted')).toContainText('68 episodes');

  // Adam hosts from episode 60, guest-hosted episode 3, and was a guest on 1 and 2.
  await page.getByRole('link', { name: 'All people' }).click();
  await page.getByLabel('Add a person').fill('Adam');
  await page.locator('#people').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}/people/adam$`));
  await page.getByRole('switch', { name: 'Hosts a run of episodes' }).click();
  await page.getByLabel('From').selectOption({ index: 11 });
  const hosted = list(page, 'Hosted');
  await expect(hosted).toContainText('11 episodes');
  await hosted.getByRole('searchbox').fill('Design Tokens, Part 7');
  await hosted.getByRole('button', { name: /Design Tokens, Part 7/ }).click();
  await expect(hosted).toContainText('12 episodes');
  await hosted.getByRole('button', { name: 'Show all 12' }).click();
  await expect(hosted.getByRole('listitem').filter({ hasText: 'Design Tokens, Part 7' })).toContainText('Guest host');

  const guest = list(page, 'Guest on');
  await guest.getByRole('searchbox').fill('Part 8');
  await expect(guest.getByRole('button', { name: /Signals, Part 8/ })).toBeVisible();
  await guest.getByRole('button', { name: /^Add all \d+$/ }).click();
  const partEights = Number((await guest.locator('span.tabular-nums').first().textContent())!.split(' ')[0]);
  expect(partEights).toBeGreaterThanOrEqual(2);
  // One role an episode: guesting on episode 3 takes it out of Hosted.
  await guest.getByRole('searchbox').fill('Design Tokens, Part 7');
  await guest.getByRole('button', { name: /Design Tokens, Part 7/ }).click();
  await expect(hosted).toContainText('11 episodes');
  await expect(guest).toContainText(`${partEights + 1} episodes`);
  await saved(page);
  await guest.getByRole('searchbox').fill('Part');
  await shot(page, '1-person');
  await guest.getByRole('searchbox').fill('');

  // The page is a real address: reloading it keeps everything.
  await page.reload();
  await hydrated(page);
  await expect(page.getByRole('heading', { name: 'Adam' })).toBeVisible();
  await expect(list(page, 'Guest on')).toContainText(`${partEights + 1} episodes`);

  // And Back returns to the list.
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}#people$`));
  await shot(page, '2-list');
  await expect(summary(page, 'Adam')).toContainText(`Hosts now, 11 episodes, guest on ${partEights + 1}`);
  await expect(summary(page, 'AdaTheHost')).toContainText('Hosts now, 68 episodes');

  // A sponsor on every "Part 8" episode.
  await page.getByLabel('Add a sponsor').fill('Acme Hosting');
  await page.locator('#sponsors').getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}/sponsors/acme-hosting$`));
  await page.getByLabel('Link').fill('https://acme.example/fixture');
  // A logo must be square: a wide one is refused with its size, a square one is kept.
  const logoFile = page.locator('input[type="file"]');
  await expect(page.getByText('Square SVG, or PNG')).toBeVisible();
  await logoFile.setInputFiles({
    name: 'wide.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 744 675"/>')
  });
  await expect(page.getByRole('alert')).toHaveText('Use a square logo. This one is 744 × 675.');
  await logoFile.setInputFiles({
    name: 'square.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="purple"/></svg>'
    )
  });
  await expect(page.getByText('Change logo')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const presents = list(page, 'Presents');
  await presents.getByRole('searchbox').fill('Part 8');
  await presents.getByRole('button', { name: /^Add all \d+$/ }).click();
  await expect(presents).toContainText(`${partEights} episodes`);
  // One episode can have a link of its own, which a reload keeps.
  const first = presents.getByRole('listitem').first();
  await first.getByRole('button', { name: /^Link on/ }).click();
  await first.getByLabel('Link on this episode').fill('https://acme.example/tracked');
  await expect(first.getByRole('button', { name: /^Own link on/ })).toBeVisible();
  await saved(page);
  await shot(page, '3-sponsor');
  await page.reload();
  await hydrated(page);
  await first.getByRole('button', { name: /^Own link on/ }).click();
  await expect(first.getByLabel('Link on this episode')).toHaveValue('https://acme.example/tracked');
  await page.getByRole('link', { name: 'All sponsors' }).click();
  await expect(page.locator('#sponsors li').filter({ hasText: 'Acme Hosting' })).toContainText(
    `Presents ${partEights} episodes`
  );
  await saved(page);
});
