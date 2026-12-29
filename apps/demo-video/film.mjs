// Renders the film with a real shutter's blur, and its sound, to out/film-<height>p.mp4.
// Usage: node film.mjs [height]
//
// Each finished frame is the average of BLUR drawings of it. The film
// is drawn in parts at once, which are blended as they are encoded.
import process from 'node:process';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { openBrowser, renderMedia, selectComposition } from '@remotion/renderer';

import { bundled } from './bundle.mjs';

const run = promisify(execFile);
const [height = '1440'] = process.argv.slice(2);
const id = 'Film';
const out = `out/film-${height}p.mp4`;
const BLUR = 4;
const PART_SECONDS = 10;
const AT_ONCE = 2;

const dir = 'out/parts';
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const serveUrl = await bundled();
const inputProps = { blur: BLUR };
const composition = await selectComposition({ serveUrl, id, inputProps });
const { fps, durationInFrames } = composition;
const parts = [];
for (let from = 0; from < durationInFrames; from += PART_SECONDS * fps) {
  parts.push({ from, to: Math.min(durationInFrames, from + PART_SECONDS * fps) - 1, file: `${dir}/${String(parts.length).padStart(2, '0')}` });
}

const began = Date.now();
const queue = [...parts];
const work = async () => {
  for (let part = queue.shift(); part; part = queue.shift()) {
    const puppeteerInstance = await openBrowser('chrome', { chromiumOptions: { gl: 'angle' } });
    await renderMedia({
      serveUrl,
      composition,
      inputProps,
      puppeteerInstance,
      codec: 'h264',
      hardwareAcceleration: 'if-possible',
      videoBitrate: '90M',
      muted: true,
      imageFormat: 'jpeg',
      jpegQuality: 95,
      scale: Number(height) / Math.min(composition.width, composition.height),
      frameRange: [part.from, part.to],
      concurrency: 5,
      outputLocation: `${part.file}-raw.mp4`
    });
    await puppeteerInstance.close({ silent: true });
    // Averages each group of BLUR drawings, then keeps one frame of each.
    await run('ffmpeg', ['-v', 'error', '-y', '-i', `${part.file}-raw.mp4`, '-vf', `tmix=frames=${BLUR},select='eq(mod(n\\,${BLUR})\\,${BLUR - 1})',setpts=N/(${fps / BLUR}*TB)`, '-r', `${fps / BLUR}`, '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', '-pix_fmt', 'yuv420p', `${part.file}.mp4`]);
    rmSync(`${part.file}-raw.mp4`);
    console.log(`${part.from / fps}s to ${Math.round((part.to + 1) / fps)}s, ${Math.round((Date.now() - began) / 1000)}s in`);
  }
};
await Promise.all(Array.from({ length: AT_ONCE }, work));

writeFileSync(`${dir}/list.txt`, parts.map(({ file }) => `file '${file.split('/').at(-1)}.mp4'`).join('\n'));
const audio = existsSync('out/score.wav') ? ['-i', 'out/score.wav', '-c:a', 'aac', '-b:a', '256k', '-shortest'] : [];
await run('ffmpeg', ['-v', 'error', '-y', '-f', 'concat', '-i', `${dir}/list.txt`, ...audio, '-c:v', 'copy', '-movflags', '+faststart', out]);
rmSync(dir, { recursive: true });
console.log(out);
process.exit();
