// Records a page as a constant-frame-rate mp4 from Chrome's screencast, and
// logs pointer moves and clicks so the composition can draw the cursor.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

const FPS = 30;
// A move takes one 30 fps frame for every 16 ms asked for. The poses in
// src/Demo.tsx are tuned to that pace.
const MOVE_PACE = 1000 / FPS / 16;

export class Recorder {
  constructor(page, name, outDir) {
    this.page = page;
    this.name = name;
    this.outDir = outDir;
    this.frameDir = join(outDir, `.frames-${name}`);
    this.frames = [];
    this.events = [];
    this.pointer = { x: 0, y: 0 };
  }

  async start() {
    rmSync(this.frameDir, { recursive: true, force: true });
    mkdirSync(this.frameDir, { recursive: true });
    const viewport = this.page.viewportSize();
    const dpr = await this.page.evaluate(() => devicePixelRatio);
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      if (this.stopped) return;
      const file = join(this.frameDir, `${String(this.frames.length).padStart(6, '0')}.jpg`);
      writeFileSync(file, Buffer.from(data, 'base64'));
      this.frames.push({ file, t: metadata.timestamp });
      this.cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    await this.cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 92,
      maxWidth: viewport.width * dpr,
      maxHeight: viewport.height * dpr,
      everyNthFrame: 1
    });
    this.t0 = Date.now() / 1000;
  }

  now() {
    return Date.now() / 1000 - this.t0;
  }

  mark(type, extra = {}) {
    this.events.push({ t: this.now(), type, x: this.pointer.x, y: this.pointer.y, ...extra });
  }

  // Goes by the clock, so a busy machine sends fewer steps, not a longer move.
  async move(x, y, ms = 600) {
    const length = ms * MOVE_PACE;
    const from = { ...this.pointer };
    const t0 = performance.now();
    for (let k = 0; k < 1; ) {
      await this.page.waitForTimeout(16);
      k = Math.min(1, (performance.now() - t0) / length);
      const e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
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
    await this.moveTo(locator, ms);
    await this.page.waitForTimeout(120);
    this.mark('click');
    await this.page.mouse.down();
    await this.page.waitForTimeout(70);
    await this.page.mouse.up();
  }

  async type(text, delay = 70) {
    this.mark('type', { text });
    await this.page.keyboard.type(text, { delay });
  }

  async key(combo) {
    this.mark('key', { combo });
    await this.page.keyboard.press(combo);
  }

  async hold(ms) {
    await this.page.waitForTimeout(ms);
  }

  async stop() {
    this.stopped = true;
    await this.cdp.send('Page.stopScreencast');
    const end = this.now();
    // Frames arrive only when the screen changes, at up to 60 a second. Sample
    // them on a fixed 30 fps clock: each output frame shows the newest frame
    // captured by then.
    const t0 = this.frames[0].t;
    const total = Math.floor((this.t0 + end - t0) * FPS);
    const lines = [];
    let j = 0;
    for (let k = 0; k < total; k++) {
      while (j + 1 < this.frames.length && this.frames[j + 1].t - t0 <= k / FPS) j++;
      lines.push(`file '${this.frames[j].file}'`, `duration ${(1 / FPS).toFixed(6)}`);
    }
    lines.push(`file '${this.frames[j].file}'`);
    const list = join(this.frameDir, 'list.txt');
    writeFileSync(list, lines.join('\n'));
    const mp4 = join(this.outDir, `${this.name}.mp4`);
    execFileSync('ffmpeg', [
      '-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list,
      '-vf', `fps=${FPS},scale=trunc(iw/2)*2:trunc(ih/2)*2`, '-c:v', 'libx264',
      '-crf', '16', '-preset', 'medium', '-pix_fmt', 'yuv420p', mp4
    ]);
    // The screencast clock starts at the first frame, the event clock at start().
    const shift = t0 - this.t0;
    const viewport = this.page.viewportSize();
    writeFileSync(
      join(this.outDir, `${this.name}.json`),
      JSON.stringify(
        {
          viewport,
          duration: end - shift,
          events: this.events.map((e) => ({ ...e, t: +(e.t - shift).toFixed(3) }))
        },
        null,
        1
      )
    );
    rmSync(this.frameDir, { recursive: true, force: true });
    const encoded = Number(
      execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', mp4])
    );
    console.log(`${this.name}: ${this.frames.length} frames, captured ${(end - shift).toFixed(2)}s, encoded ${encoded.toFixed(2)}s`);
  }
}
