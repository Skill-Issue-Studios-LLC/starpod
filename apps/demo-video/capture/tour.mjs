// Records the landing page's feature tour, its theme pictures and the picture
// that stands in for its live demo, straight into the landing page's assets.
// Usage: node capture/tour.mjs [name ...]
// SITE is a served build of whiskey.fm (capture/serve.mjs). See README.md.
import { execFile } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { themeCss } from '../../starpod.dev/src/server/site/theme.ts';
import { cutNarrow, narrowClips } from './narrow.mjs';
import { cue, DESK, EPISODE, launch, LINE, loaded, media, PHONE, SITE, stagePlay } from './pages.mjs';
import { Recorder } from './recorder.mjs';

const run = promisify(execFile);
const ffmpeg = (...args) => run('ffmpeg', ['-v', 'error', '-y', ...args]);

const RAW = fileURLToPath(new URL('../out/tour/', import.meta.url));
const LANDING = fileURLToPath(new URL('../../starpod.dev/src/assets/landing/', import.meta.url));
const FPS = 30;
/** From a JPEG's color matrix to a video's. By way of RGB: in one step, ffmpeg gives grays a green tint. */
const COLORS = 'format=gbrp,scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv';

/** Twice the size it is shown at, drawn down to it: sharper type for the same file. */
const SCREEN = { ...DESK, deviceScaleFactor: 2 };

const rail = (page, href) => page.locator(`.rail-nav a[href="${href}"]`);
/** Goes to the transcript, as its tab does, and opens all of it. */
async function readTranscript(page) {
  await page.locator('a[href="#transcript"]').first().click();
  await page.waitForTimeout(1200);
  await page.locator('#transcript [data-ep-expand]').click();
  await page.locator('a[href="#transcript"]').first().click();
  await page.waitForTimeout(2000);
}

/** Each readies its page, then returns what happens in the recording. */
const clips = {
  async watch(open) {
    const page = await open(SITE + EPISODE);
    await cue(page, LINE);
    return [page, { x: 760, y: 800 }, async (rec) => {
      await rec.hold(700);
      await rec.click(page.locator(stagePlay), 500);
      await rec.hold(2600);
      await rec.click(page.locator('.stage[data-variant="page"]').getByRole('radio', { name: /listen/i }), 700);
      await rec.hold(2400);
    }];
  },

  async transcript(open) {
    const page = await open(SITE + EPISODE);
    await cue(page, 63.5, { playing: true });
    return [page, { x: 760, y: 880 }, (rec) => rec.hold(9500)];
  },

  async seek(open) {
    const page = await open(SITE + EPISODE);
    const line = page.locator('#transcript [data-seek]').nth(1);
    // Loads the line's picture, then goes back: the jump is instant.
    await cue(page, Number(await line.getAttribute('data-seek')), { playing: true });
    await page.waitForTimeout(3000);
    await page.evaluate((media) => (document.querySelector(media).currentTime = 9), media);
    await loaded(page);
    await readTranscript(page);
    return [page, { x: 700, y: 300 }, async (rec) => {
      await rec.hold(900);
      await rec.click(line, 600);
      await rec.hold(3200);
    }];
  },

  async search(open) {
    const page = await open(SITE + '/');
    // The index loads before the recording, not during it.
    await page.keyboard.press('Meta+k');
    await page.waitForTimeout(700);
    await page.keyboard.type('mar');
    await page.waitForTimeout(1500);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(700);
    return [page, { x: 1200, y: 640 }, async (rec) => {
      await rec.hold(500);
      await rec.key('Meta+k');
      await rec.hold(600);
      await rec.type('margarita', 90);
      await rec.hold(1500);
      await rec.click(page.getByRole('option').filter({ hasText: 'Bot vs Dot' }).first(), 700);
      await page.waitForURL(/bot-vs-dot/);
      await rec.hold(900);
      await rec.click(page.locator(stagePlay), 500);
      await rec.hold(3200);
    }];
  },

  async follow(open) {
    const page = await open(SITE + EPISODE);
    await cue(page, 84, { playing: true });
    return [page, { x: 420, y: 640 }, async (rec) => {
      await rec.hold(1100);
      await rec.click(rail(page, '/'), 500);
      await rec.hold(2200);
      await rec.click(rail(page, '/about'), 500);
      await rec.hold(2600);
    }];
  },

  async people(open) {
    const page = await open(SITE + '/people');
    return [page, { x: 1100, y: 880 }, async (rec) => {
      await rec.hold(1100);
      await rec.click(page.locator('main a[href$="/people/chriscoyier"]').first(), 700);
      await page.waitForURL(/chriscoyier/);
      await rec.hold(1800);
      await rec.click(page.getByRole('button', { name: /^First speaks/ }).first(), 700);
      await rec.hold(3000);
    }];
  },

  async quote(open) {
    const page = await open(SITE + EPISODE);
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await readTranscript(page);
    const [from, to] = await page.locator('#transcript').evaluate((it, words) => {
      const texts = document.createTreeWalker(it, NodeFilter.SHOW_TEXT);
      while (texts.nextNode()) {
        const at = texts.currentNode.data.indexOf(words);
        if (at < 0) continue;
        const range = document.createRange();
        range.setStart(texts.currentNode, at);
        range.setEnd(texts.currentNode, at + words.length);
        const rects = [...range.getClientRects()];
        const [first, last] = [rects[0], rects.at(-1)];
        return [{ x: first.left + 1, y: first.top + first.height / 2 }, { x: last.right - 1, y: last.top + last.height / 2 }];
      }
      throw new Error(`The transcript does not say “${words}”`);
    }, 'Two experts, countless opinions, zero hesitation.');
    return [page, { x: 1200, y: 700 }, async (rec) => {
      await rec.hold(900);
      await rec.move(from.x, from.y, 500);
      await page.mouse.down();
      await rec.move(to.x, to.y, 1100);
      await page.mouse.up();
      await rec.hold(900);
      await rec.click(page.getByRole('button', { name: 'Share this quote' }), 500);
      await rec.hold(1500);
    }];
  },

  async phone(open) {
    const page = await open(SITE + EPISODE);
    await cue(page, 69.5, { playing: true });
    return [page, { x: 0, y: 0 }, async (rec) => {
      await rec.hold(4600);
      await rec.scroll(700, 1300);
      await rec.hold(1200);
      await rec.scroll(1700, 1500);
      await rec.hold(1400);
    }];
  }
};

/** Mint and Amber as Studio makes them, and Starpod's own dark. */
const themes = { mint: { accent: 165, mode: 'light' }, dark: null, amber: { accent: 65, mode: 'dark' } };

const still = async (page, name, size) => {
  await page.screenshot({ path: `${RAW}${name}.png` });
  await ffmpeg('-i', `${RAW}${name}.png`, '-vf', `scale=${size}:flags=lanczos`, '-q:v', '2', '-frames:v', '1', `${LANDING}${name}.jpg`);
};

const stills = {
  async themes(open) {
    for (const [name, theme] of Object.entries(themes)) {
      const page = await open(SITE + '/', { colorScheme: theme?.mode ?? 'dark' });
      if (theme) await page.addStyleTag({ content: themeCss(theme) });
      await page.waitForTimeout(1500);
      await still(page, `theme-${name}`, '1440:900');
    }
  },
  async 'whiskey-poster'(open) {
    const page = await open(SITE + '/', { colorScheme: 'dark' });
    await page.waitForTimeout(1500);
    await still(page, 'whiskey-poster', '2560:1600');
  }
};

/** The recording at a steady rate, as the landing page plays it, and its first frame. */
async function encode(name, { viewport: { width, height } }) {
  const dir = join(RAW, name);
  const { times, duration } = JSON.parse(readFileSync(join(dir, 'clip.json'), 'utf8'));
  const frames = [];
  for (let i = 0, at = 0; i < Math.floor((duration - times[0]) * FPS); i++) {
    while (at + 1 < times.length && times[at + 1] <= times[0] + i / FPS) at++;
    frames.push(`file '${at}.jpg'\nduration ${1 / FPS}`);
  }
  writeFileSync(join(dir, 'frames.txt'), frames.join('\n'));
  const input = ['-f', 'concat', '-i', join(dir, 'frames.txt')];
  const size = `scale=${name === 'phone' ? `${width * 2}:${height * 2}` : `${width}:${height}`}:flags=lanczos`;
  await Promise.all([
    ffmpeg(...input, '-vf', `${size},${COLORS},fps=${FPS}`, '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '24', '-an', '-movflags', '+faststart', `${LANDING}${name}.mp4`),
    ffmpeg('-i', join(dir, '0.jpg'), '-vf', size, '-q:v', '2', '-frames:v', '1', `${LANDING}${name}.jpg`)
  ]);
}

mkdirSync(RAW, { recursive: true });
const wanted = process.argv.slice(2);
for (const name of wanted.length ? wanted : [...Object.keys(clips), ...Object.keys(stills)]) {
  const device = name === 'phone' ? PHONE : SCREEN;
  const { open, close } = await launch(device, { ...device, colorScheme: 'light' });
  try {
    if (stills[name]) {
      await stills[name](open);
      continue;
    }
    const [page, pointer, play] = await clips[name](open);
    await page.mouse.move(pointer.x, pointer.y);
    await page.waitForTimeout(600);
    const rec = new Recorder(page, name, RAW);
    rec.pointer = pointer;
    await rec.start();
    await play(rec);
    await rec.stop();
    await encode(name, device);
    if (narrowClips.includes(name)) await cutNarrow(name);
  } finally {
    await close();
  }
}
process.exit();
