// Records a page in slow motion, so the film can play it back smoothly.
//
// The page's whole clock runs at a fraction of its speed: scripts' timers and
// frames (`slowClock`), CSS animations and transitions (the browser's own
// playback rate) and the media element. Chrome's screencast then has time to
// send dozens of sharp frames for each second of the page.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const SLOW = 1 / 4;
/** As slow as a page with a video goes: Chrome plays none slower. */
export const SLOWER = 1 / 16;
export const SLOWEST = 1 / 32;
/** The least time between kept frames, in page seconds. */
const closest = (slow) => Math.max(1 / 250, slow / 32);

/** Runs in the page before its own scripts: a clock that `__slow()` slows. */
const slowClock = () => {
  const realNow = performance.now.bind(performance);
  const RealDate = Date;
  const realTimeout = setTimeout.bind(window);
  const realInterval = setInterval.bind(window);
  const realFrame = requestAnimationFrame.bind(window);
  const epoch = RealDate.now() - realNow();
  let speed = window.__speed ?? 1;
  let from = 0;
  let base = 0;
  const now = () => base + (realNow() - from) * speed;

  performance.now = now;
  window.Date = class extends RealDate {
    constructor(...args) {
      args.length ? super(...args) : super(epoch + now());
    }
    static now() {
      return epoch + now();
    }
  };
  window.setTimeout = (run, ms = 0, ...args) => realTimeout(run, ms / speed, ...args);
  window.setInterval = (run, ms = 0, ...args) => realInterval(run, ms / speed, ...args);
  window.requestAnimationFrame = (run) => realFrame(() => run(now()));

  const rate = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate');
  const wanted = new WeakMap();
  Object.defineProperty(HTMLMediaElement.prototype, 'playbackRate', {
    get() {
      return wanted.get(this) ?? 1;
    },
    set(value) {
      wanted.set(this, value);
      rate.set.call(this, value * speed);
    }
  });

  // Setting a rate multiplies it by the current speed.
  const reapply = (media) => {
    const { playbackRate } = media;
    media.playbackRate = playbackRate;
  };

  window.__now = now;
  window.__slow = (next) => {
    base = now();
    from = realNow();
    speed = next;
    for (const media of document.querySelectorAll('video, audio')) reapply(media);
  };
  // A media element made or loaded while the page is slow starts slow too.
  for (const event of ['loadedmetadata', 'play']) {
    document.addEventListener(event, ({ target }) => reapply(target), true);
  }
};

export const prepare = (context) => context.addInitScript(slowClock);

const glide = (k) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);

export class Recorder {
  constructor(page, name, outDir, slow = SLOW) {
    this.slow = slow;
    this.page = page;
    this.dir = join(outDir, name);
    this.name = name;
    this.times = [];
    this.events = [];
    this.pointer = { x: 0, y: 0 };
  }

  async start() {
    rmSync(this.dir, { recursive: true, force: true });
    mkdirSync(this.dir, { recursive: true });
    this.viewport = this.page.viewportSize();
    const density = await this.page.evaluate(() => devicePixelRatio);
    this.cdp = await this.page.context().newCDPSession(this.page);
    await this.cdp.send('Animation.enable');
    await this.cdp.send('Animation.setPlaybackRate', { playbackRate: this.slow });
    const slowDown = (slow) => {
      window.__speed = slow;
      window.__slow?.(slow);
    };
    // Now, and in any document the page goes on to.
    await this.page.addInitScript(slowDown, this.slow);
    await this.page.evaluate(slowDown, this.slow);
    this.cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      if (this.stopped) return;
      this.cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      const t = +((metadata.timestamp - this.t0) * this.slow).toFixed(4);
      if (t - (this.times.at(-1) ?? -1) < closest(this.slow)) return;
      writeFileSync(join(this.dir, `${this.times.length}.jpg`), Buffer.from(data, 'base64'));
      this.times.push(t);
    });
    this.t0 = Date.now() / 1000;
    await this.cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 93,
      maxWidth: this.viewport.width * density,
      maxHeight: this.viewport.height * density,
      everyNthFrame: 1
    });
  }

  /** Seconds of the page's time since the recording began. */
  now() {
    return (Date.now() / 1000 - this.t0) * this.slow;
  }

  mark(type, extra = {}) {
    this.events.push({ t: +this.now().toFixed(4), type, x: +this.pointer.x.toFixed(1), y: +this.pointer.y.toFixed(1), ...extra });
  }

  /** Waits for `ms` of the page's time. */
  hold(ms) {
    return new Promise((done) => setTimeout(done, ms / this.slow));
  }

  async move(x, y, ms = 600) {
    const from = { ...this.pointer };
    const began = performance.now();
    for (let k = 0; k < 1; ) {
      await new Promise((done) => setTimeout(done, 24));
      k = Math.min(1, ((performance.now() - began) * this.slow) / ms);
      const e = glide(k);
      this.pointer = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e };
      await this.page.mouse.move(this.pointer.x, this.pointer.y);
      this.mark('move');
    }
  }

  async moveTo(locator, ms) {
    const box = await locator.boundingBox();
    if (!box) throw new Error(`${this.name}: no box for ${locator}`);
    await this.move(box.x + box.width / 2, box.y + box.height / 2, ms);
    return box;
  }

  async click(locator, ms = 700) {
    if (locator) await this.moveTo(locator, ms);
    await this.hold(80);
    this.mark('click');
    await this.page.mouse.down();
    await this.hold(70);
    await this.page.mouse.up();
  }

  async type(text, delay = 70) {
    for (const char of text) {
      this.mark('type', { text: char });
      await this.page.keyboard.type(char);
      await this.hold(delay);
    }
  }

  async key(combo) {
    this.mark('key', { combo });
    await this.page.keyboard.press(combo);
  }

  /** Scrolls on the page's own frames. */
  async scroll(y, ms = 1200) {
    this.mark('scroll', { y });
    await this.page.evaluate(
      ([y, ms]) =>
        new Promise((done) => {
          const from = scrollY;
          const began = performance.now();
          const step = (now) => {
            const k = Math.min(1, (now - began) / ms);
            const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
            scrollTo({ top: from + (y - from) * e, behavior: 'instant' });
            k < 1 ? requestAnimationFrame(step) : done();
          };
          requestAnimationFrame(step);
        }),
      [y, ms]
    );
  }

  /** The element's box in viewport pixels, for aiming the camera at it. */
  async aim(name, locator) {
    const box = await locator.first().boundingBox();
    if (box) this.mark('aim', { name, box: Object.fromEntries(Object.entries(box).map(([k, v]) => [k, Math.round(v)])) });
  }

  async stop() {
    const duration = this.now();
    this.stopped = true;
    await this.cdp.send('Page.stopScreencast');
    writeFileSync(join(this.dir, 'clip.json'), JSON.stringify({ viewport: this.viewport, duration, times: this.times, events: this.events }));
    console.log(`${this.name}: ${duration.toFixed(1)}s, ${(this.times.length / duration).toFixed(0)} frames a second`);
  }
}
