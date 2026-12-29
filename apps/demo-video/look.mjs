// A contact sheet of a composition, for judging the edit without a render.
// Usage: node look.mjs [composition] [frames a second] [from] [to]
import process from 'node:process';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, rmSync } from 'node:fs';
import { renderFrames, selectComposition } from '@remotion/renderer';

import { bundled } from './bundle.mjs';

const [id = 'Film', rate = '2', from = '0', to = '60'] = process.argv.slice(2);
const dir = 'out/look';
rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });

const serveUrl = await bundled();
const inputProps = { blur: Number(rate) / 60 };
const composition = await selectComposition({ serveUrl, id, inputProps });
await renderFrames({
  serveUrl,
  composition,
  inputProps,
  outputDir: dir,
  imageFormat: 'jpeg',
  scale: 0.5,
  concurrency: 6,
  frameRange: [Math.round(from * rate), Math.min(composition.durationInFrames, Math.round(to * rate)) - 1],
  onStart: () => {},
  onFrameUpdate: () => {}
});
const count = readdirSync(dir).length;
execFileSync('ffmpeg', ['-v', 'error', '-y', '-pattern_type', 'glob', '-i', `${dir}/*.jpeg`, '-vf', `scale=480:-1,tile=5x${Math.ceil(count / 5)}`, '-frames:v', '1', 'out/look.jpg']);
console.log(`${count} frames in out/look.jpg`);
process.exit();
