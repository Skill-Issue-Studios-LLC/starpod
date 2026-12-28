const FILE_TIMEOUT_MS = 10_000;

const files = new Map<string, Promise<unknown>>();

/** For a reader that cancels, and keeps what lands itself. Others use loadFile(). */
export async function readFile<T>(
  path: string,
  signal: AbortSignal
): Promise<T> {
  const response = await fetch(path, { signal });
  if (!response.ok) {
    throw new Error(`${path}: ${response.status}`);
  }
  return response.json();
}

/**
 * One of the site's own JSON files, asked for once a visit and shared by
 * everyone who reads it. It rejects when the file can't be had in time, and
 * the failure is forgotten, so the next reader asks again.
 */
export function loadFile<T>(path: string): Promise<T> {
  let file = files.get(path);
  if (!file) {
    file = readFile(path, AbortSignal.timeout(FILE_TIMEOUT_MS));
    file.catch(() => files.delete(path));
    files.set(path, file);
  }
  return file as Promise<T>;
}
