// Pins apps/hosted-site, the template of every site Studio builds, to the
// starpod released from this checkout and to the versions of everything else
// that this repo is tested with. The publish workflow runs it after a release
// and opens a pull request with the result. By hand:
//   pnpm install && node scripts/update-hosted-site.mjs
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const template = `${root}apps/hosted-site`;
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));

const manifest = read(`${template}/package.json`);
for (const name of Object.keys(manifest.dependencies)) {
  // starpod here is a link to packages/starpod, so its version is the one released.
  manifest.dependencies[name] = read(`${root}apps/starpod.dev/node_modules/${name}/package.json`).version;
}
writeFileSync(`${template}/package.json`, `${JSON.stringify(manifest, null, 2)}\n`);

// The template is not in the workspace, so it has a lockfile of its own.
execFileSync('pnpm', ['install', '--lockfile-only', '--ignore-workspace'], { cwd: template, stdio: 'inherit' });
console.log(manifest.dependencies);
