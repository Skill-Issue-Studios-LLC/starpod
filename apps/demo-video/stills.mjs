// Renders every still in src/Root.tsx to out/<id>.png.
// Name some to render only those: node stills.mjs og square
import process from 'node:process';
import { mkdirSync } from 'node:fs';
import { getCompositions, openBrowser, renderStill } from '@remotion/renderer';

import { bundled } from './bundle.mjs';

const named = process.argv.slice(2);
mkdirSync('out', { recursive: true });
const serveUrl = await bundled();
const puppeteerInstance = await openBrowser('chrome');
const stills = (await getCompositions(serveUrl, { puppeteerInstance })).filter(({ id }) => id !== 'Film');
const unknown = named.filter((name) => !stills.some(({ id }) => id === name));
if (unknown.length) throw new Error(`No still named ${unknown.join(', ')}. Choose from ${stills.map(({ id }) => id).join(', ')}.`);
for (const composition of stills) {
  if (named.length && !named.includes(composition.id)) continue;
  await renderStill({ serveUrl, composition, puppeteerInstance, output: `out/${composition.id}.png` });
  console.log(`out/${composition.id}.png`);
}
process.exit();
