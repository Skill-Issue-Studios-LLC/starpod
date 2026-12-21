// Renders every still in src/Root.tsx to out/<id>.png from one bundle, three
// at a time. Name some to render only those: node stills.mjs og square
import { execFile } from 'node:child_process';
import process from 'node:process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const remotion = async (...args) => (await run('pnpm', ['exec', 'remotion', ...args])).stdout;

await remotion('bundle', 'src/index.ts', '--out-dir=node_modules/.cache/stills');
// The ids are the last line; a first run also reports its browser download.
const all = (await remotion('compositions', 'node_modules/.cache/stills', '--quiet')).trim().split('\n').at(-1).split(/\s+/);
const named = process.argv.slice(2);
const queue = all.filter((id) => id !== 'StarpodDemo' && (!named.length || named.includes(id)));

const worker = async () => {
  for (let id = queue.shift(); id; id = queue.shift()) {
    await remotion('still', 'node_modules/.cache/stills', id, `out/${id}.png`);
    console.log(`out/${id}.png`);
  }
};
await Promise.all([worker(), worker(), worker()]);
