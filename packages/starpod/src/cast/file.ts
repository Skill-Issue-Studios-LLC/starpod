/**
 * `castFile()`'s entrypoint: reads the cast from a JSON file. A missing or
 * malformed file fails the build rather than dropping everyone's people.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { safeParse } from 'valibot';

import { CastSchema, type CastLoader } from './index';
import { listProblems } from '../utils/list-problems';
import { reason } from '../utils/reason';

const loadCastFile: CastLoader<{ path: string }> = async (
  { path },
  { root }
) => {
  // A file path, not a URL: `#` and `?` are part of the name.
  const file = resolve(fileURLToPath(root), path);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new Error(
      (error as NodeJS.ErrnoException).code === 'ENOENT'
        ? `[starpod] There is no cast file at ${file}.\nCreate it, or correct the path in castFile('${path}') in starpod.config.ts. The path starts from your project's root.`
        : `[starpod] The cast file ${file} could not be read: ${reason(error)}.\nCheck that castFile('${path}') in starpod.config.ts names a file you can open.`,
      { cause: error }
    );
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (error) {
    throw new Error(
      `[starpod] The cast file ${file} is not valid JSON: ${reason(error)}.\nFix the file there, then build again.`,
      { cause: error }
    );
  }
  const result = safeParse(CastSchema, json);
  if (!result.success) {
    throw new Error(
      `[starpod] The cast file ${file} has values Starpod can't use:\n${listProblems(result.issues)}\nFix them, then build again.`
    );
  }
  return result.output;
};

export default loadCastFile;
