// Cuts everything the launch posts need from out/film-1440p.mp4, out/icon.png
// and the straight screenshots in out/screens.
// Usage: node cuts.mjs, after `pnpm film`, `pnpm stills` and `pnpm capture screens`.
import { execFile } from 'node:child_process';
import { mkdirSync } from 'node:fs';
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

// The landing page's copies, at the film's full size: AV1, and H.264 for
// browsers without it. Copy them to apps/starpod.dev/src/assets/landing/ as
// film-av1.mp4 and film.mp4.
const web = ['-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart'];
await Promise.all([
  ffmpeg('-i', 'out/film-1440p.mp4', '-c:v', 'libsvtav1', '-preset', '5', '-crf', '40', '-g', '300', ...web, 'out/web-film-av1.mp4'),
  ffmpeg('-i', 'out/film-1440p.mp4', '-c:v', 'libx264', '-preset', 'slow', '-crf', '24', '-maxrate', '28M', '-bufsize', '40M', ...web, 'out/web-film.mp4')
]);

for (const size of [240, 512]) await ffmpeg('-i', 'out/icon.png', '-vf', `scale=${size}:-1:flags=lanczos`, '-frames:v', '1', `out/icon-${size}.png`);

// The set for Astro's theme page, at the size it holds, and BetaList's, which
// takes no file over 3 MB.
const sets = {
  'astro-theme': ['wide-home-dark', 'wide-episode-dark', 'wide-archive-light', 'wide-search-light', 'wide-people-dark'],
  betalist: ['4x3-studio-dark', '4x3-episode-dark', '4x3-search-light', '4x3-archive-dark', '4x3-home-light']
};
for (const [set, names] of Object.entries(sets)) {
  mkdirSync(`out/${set}`, { recursive: true });
  for (const [i, name] of names.entries()) {
    const [shape, page] = name.split('-');
    const size = shape === 'wide' ? '2560:1440' : '1600:1200';
    await ffmpeg('-i', `out/screens/${name}.png`, '-vf', `scale=${size}:flags=lanczos`, '-frames:v', '1', `out/${set}/${i + 1}-${page}.png`);
  }
}
