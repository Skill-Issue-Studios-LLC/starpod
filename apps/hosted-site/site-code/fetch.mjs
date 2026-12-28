// Run before `astro build` for a show with code of its own: starpod.dev names
// the commit in commit.json, and this gets it from GitHub.
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { gunzipSync } from 'node:zlib';

import { layOver } from './overlay.mjs';

const { repo, sha } = JSON.parse(readFileSync(new URL('./commit.json', import.meta.url), 'utf8'));
const response = await fetch(`https://codeload.github.com/${repo}/tar.gz/${sha}`, {
  signal: AbortSignal.timeout(120_000)
});
if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${repo} at ${sha}.`);
const laid = layOver(gunzipSync(Buffer.from(await response.arrayBuffer())), process.cwd());
console.log(`Laid ${laid} files of ${repo} at ${sha} over the site.`);
