// Cuts everything the launch posts need from out/film-1440p.mp4 and out/icon.png.
// Usage: node cuts.mjs, after `pnpm film` and `pnpm stills`.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ffmpeg = (...args) => run('ffmpeg', ['-v', 'error', '-y', ...args]);

// Seconds of the film. Every edge sits on a beat of the music.
const cuts = {
  film: [[0, 60]],
  teaser: [[12, 20], [32, 34], [43, 46], [55.5, 59.5]],
  'clip-search': [[24, 32]],
  'clip-player': [[32, 37]]
};
// Mastodon takes no more than 99 MB.
const encode = ['-c:v', 'libx264', '-preset', 'slow', '-crf', '18', '-maxrate', '12M', '-bufsize', '24M', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'];

const cut = async ([name, parts]) => {
  const trims = parts.map(
    ([from, to], i) =>
      `[0:v]trim=${from}:${to},setpts=PTS-STARTPTS,scale=-2:1080:flags=lanczos[v${i}];` +
      `[0:a]atrim=${from}:${to},asetpts=PTS-STARTPTS,afade=in:d=0.01,afade=out:st=${to - from - 0.03}:d=0.03[a${i}];`
  );
  const joined = `${parts.map((_, i) => `[v${i}][a${i}]`).join('')}concat=n=${parts.length}:v=1:a=1[v][a]`;
  await ffmpeg('-i', 'out/film-1440p.mp4', '-filter_complex', trims.join('') + joined, '-map', '[v]', '-map', '[a]', ...encode, `out/${name}.mp4`);
  console.log(`out/${name}.mp4`);
};

await Promise.all([cut(['film', cuts.film]), (async () => { for (const entry of Object.entries(cuts).slice(1)) await cut(entry); })()]);
for (const size of [240, 512]) await ffmpeg('-i', 'out/icon.png', '-vf', `scale=${size}:-1:flags=lanczos`, '-frames:v', '1', `out/icon-${size}.png`);
