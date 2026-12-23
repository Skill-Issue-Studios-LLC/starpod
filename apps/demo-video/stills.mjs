// Renders every still in src/Root.tsx to out/<id>.png from one bundle, three
// at a time. Name some to render only those: node stills.mjs og square
import { execFile } from 'node:child_process';
import process from 'node:process';
import { promisify } from 'node:util';

const run = promisify(execFile);
const remotion = async (...args) => (await run('pnpm', ['exec', 'remotion', ...args])).stdout;

await remotion('bundle', 'src/index.ts', '--out-dir=node_modules/.cache/stills');
// The ids are the last line; a first run also reports its browser download.
const ids = (await remotion('compositions', 'node_modules/.cache/stills', '--quiet')).trim().split('\n').at(-1).split(/\s+/);
const stills = ids.filter((id) => id !== 'StarpodDemo');
const named = process.argv.slice(2);
const unknown = named.filter((id) => !stills.includes(id));
if (unknown.length) throw new Error(`No still named ${unknown.join(', ')}. Choose from ${stills.join(', ')}.`);
const queue = named.length ? [...new Set(named)] : stills;

const worker = async () => {
  for (let id = queue.shift(); id; id = queue.shift()) {
    await remotion('still', 'node_modules/.cache/stills', id, `out/${id}.png`);
    console.log(`out/${id}.png`);
  }
};
// A failure waits for the other renders, which would outlive this process.
const results = await Promise.allSettled([worker(), worker(), worker()]);
const failed = results.find(({ status }) => status === 'rejected');
if (failed) throw failed.reason;
