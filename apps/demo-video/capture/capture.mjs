// Records each clip of the film from a running site into public/captures.
// Usage: node capture/capture.mjs [clip ...]
// SITE is a served build of whiskey.fm (capture/serve.mjs), and STUDIO the
// Studio app on its fakes, for the clips that need it. See README.md.
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { themeCss } from '../../starpod.dev/src/server/site/theme.ts';
import { prepare, Recorder, SLOWER, SLOWEST } from './recorder.mjs';

const SITE = process.env.SITE ?? 'http://localhost:4341';
const STUDIO = process.env.STUDIO ?? 'http://localhost:4322';
const OUT = fileURLToPath(new URL('../public/captures/', import.meta.url));
const MAIL = fileURLToPath(new URL('../../starpod.dev/.data/mail.json', import.meta.url));

const EPISODE = '/bot-vs-dot-the-ai-agent-wars-begin';
// "But yes, this is Whiskey Web and Whatnot", then at 72.3s "Yo, yo, I'm here."
const LINE = 65.9;
// "I'd rather it be 200 small PRs that I can understand"
const QUOTE = 1207;

const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 3 };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 4, isMobile: true, hasTouch: true };

// Hues from Studio's own presets.
const THEMES = [
  { name: 'iris', accent: 292, mode: 'light' },
  { name: 'coral', accent: 35, mode: 'dark' },
  { name: 'mint', accent: 165, mode: 'light' },
  { name: 'rose', accent: 355, mode: 'dark' }
];

/** The straight screenshots go beside the finished images. */
const SHOTS = fileURLToPath(new URL('../out/screens/', import.meta.url));
/** 16:9, as Astro's theme pages show, and 4:3 for BetaList. */
const WIDE = { viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2 };
const FOUR_BY_THREE = { viewport: { width: 1200, height: 900 }, deviceScaleFactor: 2 };

mkdirSync(OUT, { recursive: true });

const quiet = `
  astro-dev-toolbar { display: none !important; }
  ::-webkit-scrollbar { display: none; }
  /* Studio's account line, which holds the test address. */
  p:has(> .text-soft):not(:has(p)).hidden { visibility: hidden; }
`;

const media = 'video.starpod-media';
const stagePlay = '.stage[data-variant="page"] .stage-play';

/** Has the episode's video at `at` seconds, at its sharpest, paused or playing. */
async function cue(page, at, { playing = false } = {}) {
  await page.locator(stagePlay).click();
  // Sharp before the seek too: a far one can leave the player on a soft picture.
  const sharp = () => page.waitForFunction((media) => document.querySelector(media)?.videoWidth >= 1920, media, { timeout: 45_000 });
  await sharp();
  await page.waitForTimeout(1000);
  await page.evaluate(([media, at]) => (document.querySelector(media).currentTime = at), [media, at - (playing ? 0 : 0.2)]);
  await sharp();
  await page.waitForTimeout(1500);
  await page.evaluate(
    ([media, at, playing]) => {
      const video = document.querySelector(media);
      if (!playing) video.pause();
      video.currentTime = at;
    },
    [media, at, playing]
  );
  await page.waitForTimeout(1500);
}

const mediaTime = (page) => page.evaluate((media) => document.querySelector(media).currentTime, media);

/** Studio's first page, for someone new. */
async function signIn(open, options) {
  const page = await open(STUDIO + '/sign-in', options);
  const email = `film-${Date.now()}@example.com`;
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await page.getByRole('heading', { name: 'Check your email' }).waitFor();
  const link = () => (existsSync(MAIL) ? JSON.parse(readFileSync(MAIL, 'utf8'))[email] : undefined);
  while (!link()) await page.waitForTimeout(200);
  await page.goto(link());
  await page.waitForTimeout(2500);
  return page;
}

/**
 * The pages as they are, straight on: what a theme gallery or a directory
 * asks for. Each is one screen of the site in one window size.
 */
const screens = {
  async home(open, size) {
    const page = await open(SITE + '/', size);
    await page.waitForTimeout(2500);
    return page;
  },
  async episode(open, size) {
    const page = await open(SITE + EPISODE, size);
    await cue(page, QUOTE);
    await page.locator(stagePlay).click();
    await page.mouse.move(700, size.viewport.height - 20);
    await page.waitForTimeout(3500);
    return page;
  },
  async archive(open, size) {
    const page = await open(SITE + '/', size);
    const heading = page.getByRole('heading', { name: /All episodes/ });
    await heading.evaluate((it) => scrollTo(0, it.getBoundingClientRect().top + scrollY - 44));
    await page.waitForTimeout(2500);
    return page;
  },
  async search(open, size) {
    const page = await open(SITE + '/', size);
    await page.keyboard.press('Meta+k');
    await page.waitForTimeout(700);
    await page.keyboard.type('margarita', { delay: 60 });
    await page.getByRole('option').filter({ hasText: 'Bot vs Dot' }).first().waitFor();
    await page.waitForTimeout(1500);
    return page;
  },
  async people(open, size) {
    const page = await open(SITE + '/people', size);
    await page.waitForTimeout(2500);
    return page;
  },
  async studio(open, size) {
    const page = await signIn(open, size);
    await page.getByLabel('Your show’s name or link').fill('Whiskey Web and Whatnot');
    await page.getByRole('button', { name: 'Find my show' }).click();
    await page.getByRole('button', { name: /Whiskey Web and Whatnot/ }).click();
    await page.getByRole('button', { name: 'Create my site' }).waitFor();
    await page.waitForTimeout(2500);
    return page;
  }
};

const clips = {
  // The hook and the transcript: the play button fills, the episode plays,
  // and the lit line changes as the second host speaks.
  async play({ open }) {
    const page = await open(SITE + EPISODE);
    await cue(page, LINE);
    await page.mouse.move(760, 640);
    await page.waitForTimeout(2500);
    const rec = new Recorder(page, 'play', OUT);
    rec.pointer = { x: 760, y: 640 };
    await rec.start();
    await rec.aim('play', page.locator(stagePlay));
    await rec.aim('stage', page.locator('.stage[data-variant="page"]'));
    await rec.hold(300);
    await rec.click(page.locator(stagePlay), 1100);
    rec.mark('media', { at: await mediaTime(page) });
    await rec.hold(500);
    await rec.move(560, 660, 900);
    await rec.hold(8500);
    await rec.stop();
  },


  // Said in episodes: a word found in every transcript, and played from there.
  async search({ open }) {
    const page = await open(SITE + '/');
    await page.keyboard.press('Meta+k');
    await page.waitForTimeout(700);
    await page.keyboard.type('mar');
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    const rec = new Recorder(page, 'search', OUT);
    rec.pointer = { x: 1200, y: 760 };
    await rec.start();
    await rec.hold(400);
    await rec.key('Meta+k');
    await rec.hold(700);
    await rec.type('margarita', 85);
    await rec.hold(1100);
    const said = page.getByRole('option').filter({ hasText: 'Bot vs Dot' });
    await rec.aim('said', said);
    await rec.click(said.first(), 900);
    await page.waitForURL(/bot-vs-dot/);
    await rec.hold(900);
    await rec.click(page.locator(stagePlay), 700);
    await page.waitForFunction((media) => document.querySelector(media)?.currentTime > 42.2, media, { timeout: 30_000 });
    rec.mark('media', { at: await mediaTime(page) });
    await rec.hold(7500);
    await rec.stop();
  },

  // A long glide down the archive, for the camera to fly over.
  async home({ open }) {
    const page = await open(SITE + '/');
    // Every cover loads before the glide, not during it.
    for (let y = 0; y < 3600; y += 500) {
      await page.evaluate((y) => scrollTo(0, y), y);
      await page.waitForTimeout(350);
    }
    await page.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(900);
    const rec = new Recorder(page, 'home', OUT, SLOWEST);
    await rec.start();
    await rec.hold(300);
    await rec.scroll(2600, 4200);
    await rec.hold(300);
    await rec.stop();
  },

  // One moment in each of Studio's colors, made by the code that themes a
  // hosted site. Stills: the film wipes from one to the next.
  async themes({ open }) {
    mkdirSync(OUT + 'themes', { recursive: true });
    for (const { name, accent, mode } of THEMES) {
      const page = await open(SITE + EPISODE, { colorScheme: mode });
      await page.addStyleTag({ content: themeCss({ accent, mode }) });
      await cue(page, QUOTE);
      await page.mouse.move(700, 700);
      await page.waitForTimeout(3000);
      await page.screenshot({ path: `${OUT}themes/${name}.jpg`, type: 'jpeg', quality: 94 });
      await page.context().close();
    }
  },

  async screens({ open }) {
    mkdirSync(SHOTS, { recursive: true });
    for (const [shape, size] of Object.entries({ wide: WIDE, '4x3': FOUR_BY_THREE })) {
      await Promise.all(
        Object.entries(screens).map(async ([name, show]) => {
          // Studio is always dark.
          for (const colorScheme of name === 'studio' ? ['dark'] : ['dark', 'light']) {
            const page = await show(open, { ...size, colorScheme });
            await page.screenshot({ path: `${SHOTS}${shape}-${name}-${colorScheme}.png` });
            await page.context().close();
          }
        })
      );
    }
  },

  // The picture flies to the corner as the page changes under it.
  async dock({ open }) {
    const page = await open(SITE + EPISODE);
    await cue(page, 84, { playing: true });
    const rec = new Recorder(page, 'dock', OUT, SLOWER);
    rec.pointer = { x: 420, y: 560 };
    await rec.start();
    await rec.hold(500);
    await rec.click(page.locator('.rail-nav a[href="/"]'), 800);
    await rec.hold(1800);
    await rec.scroll(620, 1300);
    await rec.hold(300);
    await rec.moveTo(page.locator('.xp-card').nth(0), 700);
    await rec.moveTo(page.locator('.xp-card').nth(1), 600);
    await rec.hold(600);
    await rec.stop();
  },

  async filter({ open }) {
    const page = await open(SITE + '/');
    await page.evaluate(() => scrollTo(0, 560));
    await page.waitForTimeout(1500);
    const rec = new Recorder(page, 'filter', OUT, SLOWEST);
    rec.pointer = { x: 900, y: 700 };
    await rec.start();
    await rec.hold(200);
    await rec.click(page.getByRole('searchbox', { name: 'Filter episodes' }), 600);
    await rec.type('css', 130);
    await rec.hold(1300);
    await rec.click(page.locator('label:has(input[name=view][value=list])'), 700);
    await rec.hold(1500);
    await rec.stop();
  },

  async chapters({ open }) {
    const page = await open(SITE + EPISODE);
    await cue(page, 84, { playing: true });
    await page.evaluate(() => scrollTo(0, 830));
    await page.waitForTimeout(1200);
    const rec = new Recorder(page, 'chapters', OUT);
    rec.pointer = { x: 700, y: 520 };
    await rec.start();
    await rec.hold(200);
    await rec.click(page.getByRole('button', { name: /AI Skills War/ }).or(page.getByRole('link', { name: /AI Skills War/ })).first(), 900);
    await rec.hold(2200);
    await rec.stop();
  },

  async people({ open }) {
    const page = await open(SITE + '/people');
    const rec = new Recorder(page, 'people', OUT, SLOWEST);
    rec.pointer = { x: 900, y: 800 };
    await rec.start();
    await rec.scroll(260, 900);
    await rec.click(page.locator('main a[href*="chriscoyier"]').first(), 800);
    await rec.hold(1800);
    await rec.stop();
  },

  async listen({ open }) {
    const page = await open(SITE + EPISODE);
    await cue(page, 90, { playing: true });
    const rec = new Recorder(page, 'listen', OUT);
    rec.pointer = { x: 700, y: 560 };
    await rec.start();
    await rec.hold(200);
    await rec.click(page.locator('.stage[data-variant="page"], main').getByRole('radio', { name: /listen/i }).first(), 800);
    await rec.hold(2200);
    await rec.stop();
  },

  async phone({ open }) {
    const page = await open(SITE + EPISODE, PHONE);
    await cue(page, 71.2, { playing: true });
    const rec = new Recorder(page, 'phone', OUT);
    await rec.start();
    await rec.hold(3200);
    await rec.scroll(760, 1500);
    await rec.hold(1200);
    await rec.stop();
  },

  // Studio: a show's name in, its site out.
  async studio({ open }) {
    const page = await signIn(open);
    const rec = new Recorder(page, 'studio', OUT);
    rec.pointer = { x: 1000, y: 760 };
    const field = page.getByLabel('Your show’s name or link');
    await rec.start();
    await rec.aim('field', field);
    await rec.hold(300);
    await rec.type('Whiskey Web and Whatnot', 48);
    await rec.hold(300);
    await rec.click(page.getByRole('button', { name: 'Find my show' }), 500);
    const match = page.getByRole('button', { name: /Whiskey Web and Whatnot/ });
    await match.waitFor();
    await rec.aim('match', match);
    await rec.hold(350);
    await rec.click(match, 500);
    await page.getByRole('button', { name: 'Create my site' }).waitFor();
    rec.mark('found');
    await rec.aim('create', page.getByRole('button', { name: 'Create my site' }));
    await rec.hold(1400);
    await rec.click(page.getByRole('button', { name: 'Create my site' }), 700);
    await rec.hold(1500);
    await rec.stop();
  }
};

async function record(name) {
  const device = name === 'phone' ? PHONE : DESK;
  // Chrome's screencast follows the window, not the emulated viewport, so the
  // window has to match the device.
  const browser = await chromium.launch({
    channel: 'chrome',
    args: [
      '--autoplay-policy=no-user-gesture-required',
      `--force-device-scale-factor=${device.deviceScaleFactor}`,
      `--window-size=${device.viewport.width},${device.viewport.height}`
    ]
  });
  const open = async (url, options = {}) => {
    const context = await browser.newContext({ ...DESK, colorScheme: 'dark', ...options });
    await prepare(context);
    await context.addInitScript((css) => {
      addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = css;
        document.head.append(style);
      });
    }, quiet);
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'load', timeout: 60_000 });
    await page.waitForTimeout(1500);
    return page;
  };
  try {
    await clips[name]({ open });
  } finally {
    // A slowed page can hold up a clean close; leaving the process ends Chrome.
    await Promise.race([browser.close(), new Promise((done) => setTimeout(done, 3000))]);
  }
}

const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : Object.keys(clips)) await record(name);
process.exit();
