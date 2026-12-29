// The landing page's clips as a narrow screen shows them: the part of the
// recording where something happens, close enough to read. Cut from the
// clips in the landing page's assets, which `pnpm tour` records.
// Usage: node capture/narrow.mjs [name ...]
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ffmpeg = (...args) => run('ffmpeg', ['-v', 'error', '-y', ...args]);
const LANDING = fileURLToPath(new URL('../../starpod.dev/src/assets/landing/', import.meta.url));

/** Seconds the view takes to move from one place to the next. */
const PAN = 0.4;

/**
 * What each clip shows of its 1440 by 900 pixels: a view `width` wide and a
 * quarter taller, and its left and top edge from each time on.
 */
const views = {
  watch: { width: 600, at: [[0, 290, 30]] },
  transcript: { width: 540, at: [[0, 890, 100]] },
  seek: { width: 520, at: [[0, 306, 110]] },
  quote: { width: 600, at: [[0, 410, 112]] },
  search: { width: 600, at: [[0, 290, 20], [0.2, 418, 60], [4.2, 290, 20]] },
  people: { width: 600, at: [[0, 300, 20], [0.6, 560, 150], [1.7, 300, 20], [4.3, 300, 150]] },
  follow: { width: 600, at: [[0, 290, 20], [1.6, 840, 150]] }
};

export const narrowClips = Object.keys(views);

/** One edge over time, as an ffmpeg expression: it eases to each new place. */
const edge = (at, axis) =>
  at
    .slice(1)
    .reduce((sum, to, i) => {
      const t = `clip((t-${to[0]})/${PAN},0,1)`;
      return `${sum}+(${to[axis] - at[i][axis]})*(3-2*${t})*${t}*${t}`;
    }, String(at[0][axis]));

export async function cutNarrow(name) {
  const { width, at } = views[name];
  const size = `${width}:${width * 1.25}`;
  await Promise.all([
    ffmpeg('-i', `${LANDING}${name}.mp4`, '-vf', `crop=${size}:'${edge(at, 1)}':'${edge(at, 2)}'`, '-c:v', 'libx264', '-preset', 'veryslow', '-crf', '22', '-an', '-movflags', '+faststart', `${LANDING}${name}-narrow.mp4`),
    ffmpeg('-i', `${LANDING}${name}.jpg`, '-vf', `crop=${size}:${at[0][1]}:${at[0][2]}`, '-q:v', '2', '-frames:v', '1', `${LANDING}${name}-narrow.jpg`)
  ]);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const wanted = process.argv.slice(2);
  await Promise.all((wanted.length ? wanted : narrowClips).map(cutNarrow));
}
