// Every page an owner or a visitor reaches, checked with axe, and the
// keyboard paths axe cannot see: the skip links, the frames that hold a
// whole site, and the settings pages.
import type { Locator, Route } from '@playwright/test';

import { violations } from './axe';
import { createShow, expect, hydrated, signIn, test } from './fixture';

test.describe('the public pages', () => {
  for (const path of ['/', '/preview', '/guides', '/guides/podcast-website-builders', '/about', '/agents', '/privacy', '/terms', '/sign-in', '/no-such-page']) {
    test(`${path} has no accessibility violations`, async ({ page }) => {
      await page.goto(path);
      expect(await violations(page)).toEqual([]);
    });

    test(`${path} on a phone has no accessibility violations`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      expect(await violations(page)).toEqual([]);
    });
  }

  // Not sign-in, the preview or the app: those pages put the cursor in their one field.
  for (const path of ['/', '/guides', '/guides/podcast-website-builders', '/about', '/agents', '/privacy', '/terms']) {
    test(`${path} starts with a link to its main content`, async ({ page }) => {
      await page.goto(path);
      await page.keyboard.press('Tab');
      const skip = page.getByRole('link', { name: 'Skip to main content' });
      await expect(skip).toBeFocused();
      await expect(skip).toBeVisible();
      await page.keyboard.press('Enter');
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('MAIN');
    });
  }
});

// WCAG's width for reflow: 1280px at 400% zoom.
test('the public pages do not scroll sideways at 320px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ['/', '/preview', '/guides', '/guides/podcast-website-builders', '/about', '/agents', '/privacy', '/terms', '/sign-in']) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBe(320);
  }
});

test('the live demo lets a keyboard user past it in one step', async ({ page }) => {
  await page.goto('/');
  // The frame loads once the page has; its contents must stay out of the
  // tab order either way.
  await expect(page.locator('[data-demo] iframe')).toHaveAttribute('src', 'https://whiskey.fm/');
  await page.getByRole('link', { name: 'Take the tour' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Open whiskey.fm in a new tab' })).toBeFocused();
});

test('a guide’s wide table and the terminal can be scrolled by keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/guides/podcast-website-builders');
  const table = page.locator('.guide table');
  await table.focus();
  await expect(table).toBeFocused();

  await page.goto('/');
  const terminal = page.locator('pre');
  await terminal.focus();
  await expect(terminal).toBeFocused();
});

test('a refused sign-in says what is wrong on the field itself', async ({ page }) => {
  await page.goto('/sign-in');
  // An address the browser's own check lets through and ours does not.
  await page.getByLabel('Email').fill('someone@localhost');
  await page.getByRole('button', { name: 'Email me a link' }).click();
  const field = page.getByLabel('Email');
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription('That does not look like an email address.');
});

test('the sent-link page puts a screen reader on its heading', async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(`a11y-${Date.now()}@example.com`);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeFocused();
  expect(await violations(page)).toEqual([]);
});

test.describe('the app', () => {
  test('onboarding passes axe and asks in a heading', async ({ page }) => {
    await signIn(page, `a11y-new-${Date.now()}@example.com`);
    await expect(page).toHaveURL(/\/app\/new$/);
    await hydrated(page);
    await expect(page.getByRole('heading', { level: 1, name: 'Your show\u2019s name or link' })).toBeVisible();
    expect(await violations(page)).toEqual([]);
  });

  test('settings, a person, a sponsor and the claim page pass axe', async ({ page, feedUrl }) => {
    test.setTimeout(180_000);
    await createShow(page, feedUrl, `a11y-app-${Date.now()}@example.com`);
    expect(await violations(page), 'settings').toEqual([]);

    await page.getByRole('link', { name: /AdaTheHost/ }).click();
    await expect(page.getByRole('heading', { name: 'AdaTheHost' })).toBeVisible();
    expect(await violations(page), 'a person').toEqual([]);

    await page.getByRole('link', { name: 'All people' }).click();
    await page.getByLabel('Add a sponsor').fill('Acme Hosting');
    await page.locator('#sponsors').getByRole('button', { name: 'Add', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Acme Hosting' })).toBeVisible();
    expect(await violations(page), 'a sponsor').toEqual([]);

    await page.getByRole('link', { name: 'All sponsors' }).click();
    await page.locator('#plan').getByRole('button', { name: 'Create link' }).click();
    const claimUrl = await page.locator('#plan').getByRole('textbox', { name: 'Claim link' }).inputValue();
    expect(await violations(page), 'settings with a claim link').toEqual([]);

    await page.goto(claimUrl);
    expect(await violations(page), 'the claim page').toEqual([]);
    // The preview frame holds a whole site: Tab goes past it, not into it.
    await page.getByRole('button', { name: 'Claim this site' }).focus();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Open the preview in a new tab' })).toBeFocused();
  });

  test('the settings pages keep focus and say where you are', async ({ page, feedUrl }) => {
    test.setTimeout(180_000);
    const slug = await createShow(page, feedUrl, `a11y-focus-${Date.now()}@example.com`);
    await expect(page).toHaveTitle('The Fixture Show \u00b7 Starpod');

    // Opening a person's page hides what was pressed, so focus lands on the
    // heading of the page that opened.
    await page.getByRole('link', { name: /AdaTheHost/ }).click();
    await expect(page.getByRole('heading', { name: 'AdaTheHost' })).toBeFocused();
    await expect(page).toHaveTitle('AdaTheHost \u00b7 The Fixture Show \u00b7 Starpod');
    // That page loaded on its own says the same.
    await page.reload();
    await hydrated(page);
    await expect(page).toHaveTitle('AdaTheHost \u00b7 The Fixture Show \u00b7 Starpod');

    // Coming back lands on the section, not at the top of the document.
    await page.getByRole('link', { name: 'All people' }).click();
    await expect(page.getByRole('heading', { name: 'People' })).toBeFocused();
    await expect(page).toHaveTitle('The Fixture Show \u00b7 Starpod');

    // Removing a person comes back the same way.
    await page.getByRole('link', { name: /Grace Byte/ }).click();
    await page.getByRole('button', { name: /^Remove Grace Byte/ }).click();
    await expect(page).toHaveURL(new RegExp(`/app/${slug}#people$`));
    await expect(page.getByRole('heading', { name: 'People' })).toBeFocused();
  });

  test('renaming a person renames the page, and leaves what was said about their photo alone', async ({ page, feedUrl }) => {
    test.setTimeout(180_000);
    const slug = await createShow(page, feedUrl, `a11y-rename-${Date.now()}@example.com`);
    await page.route('**/photo', (route) => route.fulfill({ json: { url: 'https://cdn.fixture.example/new.jpg' } }));
    await page.goto(`/app/${slug}/people/grace-byte`);
    await hydrated(page);
    await page
      .locator('input[type="file"]')
      .first()
      .setInputFiles({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(10) });
    const said = page.getByRole('status').filter({ hasText: 'photo is set' });
    await expect(said).toHaveText('Grace Byte\u2019s photo is set');

    await page.getByLabel('Name', { exact: true }).fill('Grace Hopper');
    await expect(page).toHaveTitle('Grace Hopper \u00b7 The Fixture Show \u00b7 Starpod');
    // Said once, when it happened: new words here would be read out per keystroke.
    await expect(said).toHaveText('Grace Byte\u2019s photo is set');
  });

  test('the preview is one Tab stop, with a way in for the keyboard', async ({ page, feedUrl }) => {
    test.setTimeout(180_000);
    await createShow(page, feedUrl, `a11y-frame-${Date.now()}@example.com`);
    const frame = page.locator('iframe[title="Your site, as last built"]');
    await expect(frame).toBeVisible({ timeout: 60_000 });
    await page.getByRole('link', { name: 'Open preview' }).focus();
    await page.keyboard.press('Tab');
    const enter = page.getByRole('button', { name: 'Move into the preview' });
    await expect(enter).toBeFocused();
    await expect(enter).toBeInViewport();
    await page.keyboard.press('Enter');
    await expect(frame).toBeFocused();
  });

  test('a host moved by keyboard keeps focus and says where they landed', async ({ page, feedUrl }) => {
    test.setTimeout(180_000);
    await createShow(page, feedUrl, `a11y-order-${Date.now()}@example.com`);
    const names = () => page.locator('#people li a span:first-child').allInnerTexts();
    const said = page.locator('#people').getByRole('status');
    expect((await names()).slice(0, 2)).toEqual(['AdaTheHost', 'Grace Byte']);

    await page.getByRole('button', { name: 'Move AdaTheHost down' }).focus();
    await page.keyboard.press('Enter');
    expect((await names()).slice(0, 2)).toEqual(['Grace Byte', 'AdaTheHost']);
    await expect(said).toHaveText('AdaTheHost moved to 2 of 2');
    // Last of two disables Down, so focus goes to Up rather than nowhere.
    await expect(page.getByRole('button', { name: 'Move AdaTheHost up' })).toBeFocused();

    await page.keyboard.press('Enter');
    expect((await names()).slice(0, 2)).toEqual(['AdaTheHost', 'Grace Byte']);
    await expect(said).toHaveText('AdaTheHost moved to 1 of 2');
    await expect(page.getByRole('button', { name: 'Move AdaTheHost down' })).toBeFocused();
  });

  test('the accent color is one radio group the arrow keys walk', async ({ page, feedUrl }) => {
    test.setTimeout(180_000);
    await createShow(page, feedUrl, `a11y-look-${Date.now()}@example.com`);
    await expect(page.getByRole('radio', { name: /^(Iris|Sky|Aqua|Mint|Lime|Amber|Coral|Rose)$/ })).toHaveCount(8);

    await page.getByRole('radio', { name: 'Iris' }).focus();
    await page.keyboard.press('ArrowRight');
    const sky = page.getByRole('radio', { name: 'Sky' });
    await expect(sky).toBeChecked();
    await expect(sky).toBeFocused();
    // And it is the swatch, so the focus ring is on the color itself.
    expect(await sky.evaluate((el) => getComputedStyle(el).outlineWidth)).not.toBe('0px');
  });

  // 1280 by 900, and WCAG's size for reflow: 1280 by 1024 at 400% zoom.
  for (const [width, height] of [[1280, 900], [320, 256]] as const) {
    test(`nothing that takes focus in the settings is under a bar, at ${width} by ${height}`, async ({ page, feedUrl }) => {
      test.setTimeout(180_000);
      await createShow(page, feedUrl, `a11y-covered-${Date.now()}@example.com`);
      await page.setViewportSize({ width, height });
      /** Tabs from the top bar to the publish bar, or back, and lists what cannot be seen at all. */
      const covered = async (key: 'Tab' | 'Shift+Tab', until: string) => {
        const found: string[] = [];
        for (let stops = 0; stops < 100; stops++) {
          await page.keyboard.press(key);
          const at = await page.evaluate((end) => {
            const el = document.activeElement!;
            // A radio drawn by its label is seen by its label.
            const shown = el.closest('label') ?? el;
            const box = shown.getBoundingClientRect();
            // A grid of points over the control: one that reaches it is enough.
            const seen = [0.1, 0.3, 0.5, 0.7, 0.9].some((y) =>
              [0.1, 0.5, 0.9].some((x) => {
                const hit = document.elementFromPoint(box.x + box.width * x, box.y + box.height * y);
                return hit !== null && (shown.contains(hit) || hit.contains(shown));
              })
            );
            return { name: el.getAttribute('aria-label') || el.textContent || el.id, seen, done: el.matches(end) };
          }, until);
          if (at.done) return found;
          if (!at.seen) found.push(at.name || 'unnamed');
        }
        throw new Error(`Never reached ${until}`);
      };
      await page.getByRole('link', { name: 'Show', exact: true }).focus();
      expect(await covered('Tab', '.publish-bar button')).toEqual([]);
      expect(await covered('Shift+Tab', 'nav[aria-label="Settings sections"] a')).toEqual([]);
    });
  }

  test('focus inside a bar, or back in it from the preview, leaves the page where it is', async ({ page, feedUrl }) => {
    test.setTimeout(180_000);
    await createShow(page, feedUrl, `a11y-bar-scroll-${Date.now()}@example.com`);
    const scrolled = (y: number) => page.evaluate((top) => (scrollTo({ top }), scrollY), y);
    const scrollTop = () => page.evaluate(() => scrollY);
    const first = page.getByRole('link', { name: 'Show', exact: true });

    await page.setViewportSize({ width: 1280, height: 900 });
    for (const control of [first, page.getByRole('button', { name: 'Update preview' })]) {
      const from = await scrolled(1500);
      await control.evaluate((el: HTMLElement) => el.focus());
      expect(await scrollTop()).toBe(from);
      await page.keyboard.press('Tab');
      expect(await scrollTop()).toBe(from);
    }

    await page.setViewportSize({ width: 390, height: 844 });
    const from = await scrolled(1500);
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Preview', exact: true })).toBeFocused();
    expect(await scrollTop()).toBe(from);
  });

  test('a short page still says that edits are not saved, and covers nothing with it', async ({ page, feedUrl }) => {
    test.setTimeout(180_000);
    await createShow(page, feedUrl, `a11y-short-${Date.now()}@example.com`);
    await page.setViewportSize({ width: 320, height: 256 });
    await page.route('**/draft', (route) => route.fulfill({ status: 401, json: {} }));
    const tagline = page.getByLabel('Tagline');
    await tagline.fill('Written while signed out.');
    const notice = page.getByRole('link', { name: 'Not saved. See why' });
    await expect(notice).toBeInViewport({ ratio: 1 });
    await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight }));
    await expect(notice).toBeInViewport({ ratio: 1 });

    await tagline.blur();
    await tagline.focus();
    const [field, line] = [await tagline.boundingBox(), await notice.boundingBox()];
    expect(field!.y).toBeGreaterThanOrEqual(line!.y + line!.height);

    await notice.click();
    await expect(page.getByText('You’re signed out, so your changes aren’t saved.')).toBeInViewport({ ratio: 1 });
  });

  test('the domain section keeps focus through its question, and its records pass axe', async ({ page, feedUrl }) => {
    test.setTimeout(180_000);
    await createShow(page, feedUrl, `a11y-domain-${Date.now()}@example.com`);
    const name = `a11y${Date.now().toString(36)}.fm`;
    const status = page.getByTestId('domain-status');
    await page.getByLabel('Your domain').fill(name);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await expect(status).toHaveText('Waiting for your TXT record\u2026');
    expect(await violations(page), 'the record that shows the domain is theirs').toEqual([]);

    // Once that record is found, the ones that point the domain here.
    expect((await page.request.post(`/api/dev/domains/${name}/prove`)).status()).toBe(204);
    await expect(status).toHaveText('Waiting for your DNS\u2026', { timeout: 30_000 });
    expect(await violations(page), 'the records to add').toEqual([]);

    // Remove is replaced by the question it asks, so focus goes to it.
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Confirm removal' })).toBeFocused();
    await page.getByRole('button', { name: 'Keep it' }).click();
    await expect(page.getByRole('button', { name: 'Remove', exact: true })).toBeFocused();

    // Removing it for real lands on what takes its place, each time.
    const connect = page.getByRole('heading', { name: 'Connect a domain you own' });
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('button', { name: 'Yes, remove it' }).click();
    await expect(connect).toBeFocused();

    await page.getByLabel('Your domain').fill(`again${Date.now().toString(36)}.fm`);
    await page.getByRole('button', { name: 'Connect', exact: true }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await page.getByRole('button', { name: 'Yes, remove it' }).click();
    await expect(connect).toBeFocused();
  });

  test('a button that is working, or that its answer takes away, never drops focus', async ({ page, feedUrl }) => {
    test.setTimeout(180_000);
    const slug = await createShow(page, feedUrl, `a11y-busy-${Date.now()}@example.com`);

    /** Presses it by keyboard, checks that focus is still on it, then lets the answer through. */
    const press = async (button: Locator, url: string | RegExp, answer: Parameters<Route['fulfill']>[0]) => {
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      await page.route(url, async (route) => {
        await held;
        await route.fulfill(answer);
      }, { times: 1 });
      const asked = page.waitForRequest(url);
      const pressed = await button.elementHandle();
      await button.focus();
      await page.keyboard.press('Enter');
      await asked;
      await expect.poll(() => pressed!.evaluate((el) => el.matches(':disabled, [aria-disabled="true"]'))).toBe(true);
      expect(await pressed!.evaluate((el) => el === document.activeElement)).toBe(true);
      release();
    };
    const refusal = { status: 500, json: { error: 'It broke.' } };

    // The webhook: refused, the field says why; taken, the button is still there; given up, the field is what is left.
    const contact = page.locator('#contact');
    const webhook = contact.getByLabel('Send them to a webhook instead');
    const url = 'https://discord.com/api/webhooks/1/x';
    await webhook.fill(url);
    await press(contact.getByRole('button', { name: 'Test and use it' }), '**/contact-webhook', refusal);
    await expect(webhook).toBeFocused();
    await expect(webhook).toHaveAccessibleDescription('It broke.');
    await press(contact.getByRole('button', { name: 'Test and use it' }), '**/contact-webhook', { json: { url } });
    await expect(contact.getByRole('status')).toContainText('Messages go to Discord');
    await expect(contact.getByRole('button', { name: 'Test and use it' })).toBeFocused();
    await press(contact.getByRole('button', { name: 'Email me instead' }), '**/contact-webhook', { json: { url: null } });
    await expect(contact.getByRole('status')).toContainText('We email messages to');
    await expect(webhook).toBeFocused();

    // An owner who has gone on to something else is left there.
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/contact-webhook', async (route) => {
      await held;
      await route.fulfill(refusal);
    }, { times: 1 });
    await webhook.fill(url);
    await contact.getByRole('button', { name: 'Test and use it' }).press('Enter');
    await page.getByLabel('Your domain').focus();
    answer();
    await expect(webhook).toHaveAccessibleDescription('It broke.');
    await expect(page.getByLabel('Your domain')).toBeFocused();

    // One who has only scrolled on is not pulled back, by any answer.
    const scrolledOn = async (button: string, reply: Parameters<Route['fulfill']>[0]) => {
      let release = () => {};
      const waiting = new Promise<void>((resolve) => (release = resolve));
      await page.route('**/contact-webhook', async (route) => {
        await waiting;
        await route.fulfill(reply);
      }, { times: 1 });
      await contact.getByRole('button', { name: button }).click();
      const top = await page.evaluate(() => (scrollTo({ top: 0 }), scrollY));
      release();
      return () => page.evaluate(() => scrollY).then((y) => expect(y).toBe(top));
    };
    await webhook.fill(url);
    let stayed = await scrolledOn('Test and use it', refusal);
    await expect(webhook).toBeFocused();
    await stayed();
    stayed = await scrolledOn('Test and use it', { json: { url } });
    await expect(contact.getByRole('status')).toContainText('Messages go to Discord');
    await stayed();
    stayed = await scrolledOn('Email me instead', { json: { url: null } });
    await expect(webhook).toBeFocused();
    await stayed();

    // The claim link: made, it is a field to copy from; withdrawn, the offer is back.
    const plan = page.locator('#plan');
    await plan.getByRole('button', { name: 'Create link' }).press('Enter');
    await expect(plan.getByRole('textbox', { name: 'Claim link' })).toBeFocused();
    await press(plan.getByRole('button', { name: 'Make a new link' }), '**/claim', refusal);
    await expect(plan.getByRole('alert')).toHaveText('It broke.');
    await expect(plan.getByRole('button', { name: 'Make a new link' })).toBeFocused();
    await plan.getByRole('button', { name: 'Withdraw' }).press('Enter');
    await expect(plan.getByRole('button', { name: 'Create link' })).toBeFocused();

    // Deleting: thought better of, then refused.
    const remove = page.locator('#delete');
    await remove.getByRole('button', { name: 'Delete this show\u2026' }).press('Enter');
    await remove.getByRole('button', { name: 'Keep it' }).press('Enter');
    await expect(remove.getByRole('button', { name: 'Delete this show\u2026' })).toBeFocused();
    await page.keyboard.press('Enter');
    await remove.getByRole('textbox').fill(slug);
    await press(remove.getByRole('button', { name: 'Delete for good' }), /\/api\/shows\/[^/]+$/, refusal);
    await expect(remove.getByRole('alert')).toHaveText('It broke.');
    await expect(remove.getByRole('button', { name: 'Delete for good' })).toBeFocused();

    // Connecting a domain replaces the form with the domain's card.
    const name = `busy${Date.now().toString(36)}.fm`;
    await page.getByLabel('Your domain').fill(name);
    await page.getByRole('button', { name: 'Connect', exact: true }).press('Enter');
    await expect(page.getByRole('heading', { name })).toBeFocused();

    // The publish bar's buttons give way to how the build is going.
    await page.getByRole('button', { name: 'Update preview' }).press('Enter');
    const bar = page.getByRole('region', { name: 'Publish' });
    await expect(bar).toBeFocused();
    await expect(page.getByText('Preview updated')).toBeVisible({ timeout: 30_000 });
    await expect(bar).toBeFocused();
    await page.keyboard.press('Tab');
    expect(await bar.evaluate((el) => el.contains(document.activeElement))).toBe(true);

    // Published, with nothing left to say, the bar itself goes when it is dismissed.
    await page.getByRole('button', { name: 'Start Standard — $19/mo' }).click();
    await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.reload();
    await hydrated(page);
    await page.route('**/update', (route) => route.fulfill(refusal), { times: 1 });
    await page.getByRole('button', { name: 'Update from feed' }).press('Enter');
    await page.getByRole('button', { name: 'Dismiss' }).press('Enter');
    await expect(bar).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
  });
});
