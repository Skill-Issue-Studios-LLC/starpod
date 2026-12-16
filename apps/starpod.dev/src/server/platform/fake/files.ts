import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

// The fakes keep their state in JSON files under .data/ so it survives a
// dev-server restart and an e2e test can read it.
export function readJson<T>(path: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function updateJson<T>(path: string, fallback: T, update: (value: T) => T): T {
  const next = update(readJson(path, fallback));
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(next, null, 2));
  return next;
}
