// What every recording shares: the site it is of, the browser, and an episode
// ready to play.
import { chromium } from '@playwright/test';

import { prepare } from './recorder.mjs';

export const SITE = process.env.SITE ?? 'http://localhost:4341';

export const EPISODE = '/bot-vs-dot-the-ai-agent-wars-begin';
// "But yes, this is Whiskey Web and Whatnot", then at 72.3s "Yo, yo, I'm here."
export const LINE = 65.9;

export const DESK = { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 3 };
export const PHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 4, isMobile: true, hasTouch: true };

const quiet = `
  astro-dev-toolbar { display: none !important; }
  ::-webkit-scrollbar { display: none; }
  /* Studio's account line, which holds the test address. */
  p:has(> .text-soft):not(:has(p)).hidden { visibility: hidden; }
`;

export const media = 'video.starpod-media';
export const stagePlay = '.stage[data-variant="page"] .stage-play';

/** Has the episode's video at `at` seconds, at its sharpest, paused or playing. */
export async function cue(page, at, { playing = false } = {}) {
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
  await loaded(page);
  await page.waitForTimeout(1500);
}

/** Waits for the picture at the player's own time, not the one it left. */
export const loaded = (page) =>
  page.waitForFunction(
    (media) => {
      const video = document.querySelector(media);
      return !video.seeking && video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA;
    },
    media,
    { timeout: 45_000 }
  );

export const mediaTime = (page) => page.evaluate((media) => document.querySelector(media).currentTime, media);

/** A Chrome of the device's size: `open(url)` gives a page ready to record. */
export async function launch(device, defaults = {}) {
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
    const context = await browser.newContext({ ...DESK, colorScheme: 'dark', ...defaults, ...options });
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
  // A slowed page can hold up a clean close; leaving the process ends Chrome.
  const close = () => Promise.race([browser.close(), new Promise((done) => setTimeout(done, 3000))]);
  return { open, close };
}
