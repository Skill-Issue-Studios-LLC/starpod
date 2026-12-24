// Records each demo scene from a running Starpod site into public/captures.
// Usage: node capture/capture.mjs [scene ...]   (BASE defaults to :4341)
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Recorder } from './recorder.mjs';

const BASE = process.env.BASE ?? 'http://localhost:4341';
const OUT = fileURLToPath(new URL('../public/captures/', import.meta.url));
const EPISODE = '/bot-vs-dot-the-ai-agent-wars-begin';
const DESKTOP = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 };
const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };

mkdirSync(OUT, { recursive: true });

const hideDevChrome = `
  astro-dev-toolbar { display: none !important; }
  ::-webkit-scrollbar { display: none; }
`;

async function open(browser, options, path, { colorScheme = 'light', css = '' } = {}) {
  const context = await browser.newContext({ ...options, colorScheme });
  await context.addInitScript((style) => {
    addEventListener('DOMContentLoaded', () => {
      const el = document.createElement('style');
      el.textContent = style;
      document.head.append(el);
    });
  }, hideDevChrome + css);
  const page = await context.newPage();
  await page.goto(BASE + path, { waitUntil: 'networkidle', timeout: 180_000 });
  await page.waitForTimeout(800);
  return page;
}

// Plays the episode long enough for hls.js to pick a sharp rendition, then
// parks it at `at` seconds, paused.
async function warmVideo(page, at) {
  await page.locator('.stage[data-variant="page"] .stage-play').click();
  await page.waitForFunction(() => document.querySelector('video.starpod-media')?.currentTime > 0, null, { timeout: 60_000 });
  await page.waitForTimeout(9000);
  await page.evaluate((at) => {
    const v = document.querySelector('video.starpod-media');
    v.pause();
    v.currentTime = at;
  }, at);
  await page.waitForTimeout(3000);
  const width = await page.evaluate(() => document.querySelector('video.starpod-media').videoWidth);
  console.log(`  video width after warm-up: ${width}`);
}

async function smoothScroll(page, y, ms = 1200) {
  await page.evaluate(
    ([y, ms]) =>
      new Promise((done) => {
        const from = scrollY;
        const t0 = performance.now();
        const step = (now) => {
          const k = Math.min(1, (now - t0) / ms);
          const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
          scrollTo(0, from + (y - from) * e);
          k < 1 ? requestAnimationFrame(step) : done();
        };
        requestAnimationFrame(step);
      }),
    [y, ms]
  );
}

const scenes = {
  async home(browser) {
    const page = await open(browser, DESKTOP, '/');
    const rec = new Recorder(page, 'home', OUT);
    rec.pointer = { x: 1100, y: 700 };
    await rec.start();
    await rec.hold(600);
    await rec.moveTo(page.getByRole('button', { name: 'Play episode', exact: true }), 1100);
    await rec.hold(500);
    await rec.move(900, 600, 700);
    await smoothScroll(page, 144, 1400);
    await rec.hold(300);
    const cards = page.locator('.xp-card');
    await rec.moveTo(cards.nth(1), 700);
    await rec.hold(500);
    await rec.moveTo(cards.nth(2), 500);
    await rec.hold(400);
    await rec.click(page.getByRole('searchbox', { name: 'Filter episodes' }), 800);
    await rec.type('css', 160);
    await rec.hold(1600);
    await rec.click(page.locator('label:has(input[name=view][value=list])'), 800);
    await rec.hold(1400);
    await rec.click(page.locator('label:has(input[name=view][value=grid])'), 600);
    await rec.hold(1000);
    await rec.stop();
    await page.context().close();
  },

  async episode(browser) {
    const page = await open(browser, DESKTOP, EPISODE);
    await warmVideo(page, 6);
    const rec = new Recorder(page, 'episode', OUT);
    rec.pointer = { x: 1000, y: 750 };
    await rec.start();
    await rec.hold(400);
    await rec.click(page.locator('.stage[data-variant="page"] .stage-play'), 900);
    await rec.hold(1200);
    await smoothScroll(page, 1500, 1400);
    await rec.hold(300);
    const chip = page.locator('.seek-chip').nth(14);
    await chip.scrollIntoViewIfNeeded();
    await rec.hold(300);
    await rec.click(chip, 800);
    await rec.hold(1600);
    await smoothScroll(page, 0, 1400);
    await rec.hold(3500);
    await rec.click(page.locator('.ep-presets [data-preset="watch"]'), 900);
    await rec.hold(2200);
    await rec.click(page.locator('.ep-presets [data-preset="read"]'), 700);
    await rec.hold(2600);
    await rec.click(page.locator('.ep-presets [data-preset="balanced"]'), 700);
    await rec.hold(1500);
    await rec.stop();
    await page.context().close();
  },

  async search(browser) {
    const page = await open(browser, DESKTOP, EPISODE);
    await warmVideo(page, 1500);
    await page.evaluate(() => document.querySelector('video.starpod-media').play());
    await page.waitForTimeout(1500);
    const rec = new Recorder(page, 'search', OUT);
    rec.pointer = { x: 1100, y: 500 };
    await rec.start();
    await rec.hold(700);
    await rec.key('Meta+k');
    await rec.hold(700);
    await rec.type('brad frost', 110);
    await rec.hold(1400);
    await rec.click(page.getByRole('dialog', { name: 'Search episodes' }).getByRole('option').first(), 900);
    await rec.hold(2600);
    await rec.click(page.locator('.rail-nav a[href="/about"]'), 1000);
    await rec.hold(2400);
    await rec.click(page.locator('.dock-controls').getByRole('radio', { name: /listen/i }), 1000);
    await rec.hold(2200);
    await rec.stop();
    await page.context().close();
  },

  async themes(browser) {
    const looks = {
      'theme-dark': { colorScheme: 'dark', css: '' },
      'theme-amber': {
        colorScheme: 'dark',
        css: `:root { --accent: oklch(78% 0.15 70) !important; --accent-ink: oklch(86% 0.11 75) !important;
          --accent-soft: oklch(28% 0.06 60) !important; --glow-a: oklch(80% 0.15 75) !important;
          --glow-b: oklch(66% 0.19 45) !important; --ground: oklch(15% 0.02 50) !important;
          --surface: oklch(18.5% 0.022 50) !important; --raised: oklch(23% 0.025 50) !important;
          --line: oklch(27% 0.03 50) !important; }`
      },
      'theme-mint': {
        colorScheme: 'light',
        css: `:root { --accent: oklch(62% 0.15 160) !important; --accent-ink: oklch(45% 0.12 165) !important;
          --accent-soft: oklch(95% 0.035 160) !important; --glow-a: oklch(88% 0.09 160) !important;
          --glow-b: oklch(62% 0.15 160) !important; --ground: oklch(97.5% 0.008 160) !important;
          --ink: oklch(24% 0.04 170) !important; }`
      }
    };
    for (const [name, look] of Object.entries(looks)) {
      const page = await open(browser, DESKTOP, '/', look);
      const rec = new Recorder(page, name, OUT);
      rec.pointer = { x: 1250, y: 520 };
      await rec.start();
      await rec.moveTo(page.getByRole('button', { name: 'Play episode', exact: true }), 900);
      await rec.hold(500);
      await smoothScroll(page, 420, 1800);
      await rec.hold(700);
      await rec.stop();
      await page.context().close();
    }
  },

  async phone(browser) {
    const page = await open(browser, PHONE, EPISODE);
    await warmVideo(page, 1500);
    await smoothScroll(page, 0, 10);
    const rec = new Recorder(page, 'phone', OUT);
    rec.pointer = { x: 200, y: 600 };
    await rec.start();
    await rec.hold(800);
    await rec.click(page.locator('.stage[data-variant="page"] .stage-play'), 700);
    await rec.hold(2500);
    await smoothScroll(page, 900, 1600);
    await rec.hold(1500);
    await smoothScroll(page, 2200, 1600);
    await rec.hold(1500);
    await rec.stop();
    await page.context().close();
  },

  async agents() {
    const get = async (path, headers = {}) => (await fetch(BASE + path, { headers })).text();
    const llms = await get('/llms.txt');
    const md = await get(`${EPISODE}.html.md`);
    writeFileSync(
      OUT + 'agents.json',
      JSON.stringify({ llms: llms.split('\n').slice(0, 18), md: md.split('\n').slice(0, 22) }, null, 1)
    );
    console.log('agents: wrote agents.json');
  }
};

const wanted = process.argv.slice(2);
// Chrome's screencast follows the window, not the emulated viewport, so each
// scene gets a browser whose window matches its device.
function launch({ viewport, deviceScaleFactor }) {
  return chromium.launch({
    channel: 'chrome',
    args: [
      '--autoplay-policy=no-user-gesture-required',
      `--force-device-scale-factor=${deviceScaleFactor}`,
      `--window-size=${viewport.width},${viewport.height}`
    ]
  });
}

for (const name of wanted.length ? wanted : Object.keys(scenes)) {
  console.log(`scene ${name}`);
  const browser = await launch(name === 'phone' ? PHONE : DESKTOP);
  await scenes[name](browser);
  await browser.close();
}
