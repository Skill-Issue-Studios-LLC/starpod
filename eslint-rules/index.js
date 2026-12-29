import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';

import fetchSignal from './fetch-signal.js';
import ownedParts from './owned-parts.js';

const source = createHash('sha256');
for (const file of readdirSync(import.meta.dirname).sort()) {
  source.update(readFileSync(new URL(file, import.meta.url)));
}

export default {
  // `eslint --cache` lints a file again when a plugin's version changes, and
  // otherwise never notices that a rule did.
  meta: { name: 'starpod', version: source.digest('hex') },
  rules: { 'fetch-signal': fetchSignal, 'owned-parts': ownedParts }
};
