const LONGEST_SILENCE_MS = 10_000;

const files = new Map<string, Promise<unknown>>();

/**
 * For a reader that cancels, and keeps what lands itself. Others use
 * loadFile(). `heard` is called as the headers and each part of the body arrive.
 */
export async function readFile<T>(
  path: string,
  signal: AbortSignal,
  heard?: () => void
): Promise<T> {
  const response = await fetch(path, { signal });
  if (!response.ok) {
    throw new Error(`${path}: ${response.status}`);
  }
  if (!heard || !response.body) {
    return response.json();
  }
  heard();
  const body = response.body.pipeThrough(
    new TransformStream({
      transform(part, out) {
        heard();
        out.enqueue(part);
      }
    })
  );
  return new Response(body).json();
}

/**
 * One of the site's own JSON files, asked for once a visit and shared by
 * everyone who reads it. It rejects once nothing has arrived for 10 seconds,
 * however long the whole file takes, and the failure is forgotten, so the
 * next reader asks again.
 */
export function loadFile<T>(path: string): Promise<T> {
  let file = files.get(path);
  if (!file) {
    const silence = new AbortController();
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const heard = () => {
      clearTimeout(deadline);
      deadline = setTimeout(() => silence.abort(), LONGEST_SILENCE_MS);
    };
    heard();
    file = readFile(path, silence.signal, heard).finally(() =>
      clearTimeout(deadline)
    );
    file.catch(() => files.delete(path));
    files.set(path, file);
  }
  return file as Promise<T>;
}
