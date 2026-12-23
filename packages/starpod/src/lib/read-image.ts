/**
 * Reads the size and format of remote images, a few at a time and with
 * retries. It imports nothing of Astro's, so the integration itself can use
 * it (src/on-demand.ts) as well as the pages (lib/remote-image.ts), each with
 * the `inferRemoteSize` it can reach.
 */
const READ_TIMEOUT_MS = 10_000;
// An archive has hundreds of images. Read at once, they queue behind each
// other in the network and at their host while every timeout is running.
const MAX_READS = 32;
const RETRY_AFTER_MS = [500, 1500];

export type RemoteSize = { width: number; height: number; format: string };

type Read = { size: RemoteSize } | { error: string; final?: boolean };

const positive = (n: number) => Number.isFinite(n) && n > 0;

/** A reader of images: undefined, and named in the log, when one can't be. */
export function imageReader(infer: (src: string) => Promise<RemoteSize>) {
  let reading = 0;
  const queue: Array<() => void> = [];

  async function inTurn<T>(read: () => Promise<T>): Promise<T> {
    if (reading < MAX_READS) {
      reading++;
    } else {
      await new Promise<void>((resolve) => queue.push(resolve));
    }
    try {
      return await read();
    } finally {
      const next = queue.shift();
      if (next) {
        next();
      } else {
        reading--;
      }
    }
  }

  // Reads in a row that each host left to time out. After a full batch of them
  // the host counts as down, so it costs a build two timeouts, not three for
  // every batch of its images.
  const silent = new Map<string, number>();

  async function readOnce(src: string): Promise<Read> {
    const host = URL.canParse(src) ? new URL(src).host : src;
    if ((silent.get(host) ?? 0) >= MAX_READS) {
      return { error: `${host} is not answering`, final: true };
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<undefined>((resolve) => {
      timer = setTimeout(() => resolve(undefined), READ_TIMEOUT_MS);
    });
    try {
      const size = await Promise.race([infer(src), timeout]);
      if (!size) {
        silent.set(host, (silent.get(host) ?? 0) + 1);
        return { error: `no answer in ${READ_TIMEOUT_MS / 1000}s` };
      }
      silent.delete(host);
      const { width, height, format } = size;
      return positive(width) && positive(height)
        ? { size: { width, height, format } }
        : { error: 'it has no width or height', final: true };
    } catch (error) {
      const { name, message } = error as Error;
      // Astro says NoImageMetadata of an answer that isn't an image. Any other
      // error can be the network's: it doesn't say which, so it is retried.
      const final = name === 'NoImageMetadata';
      if (final) {
        silent.delete(host);
      }
      return { error: message, final };
    } finally {
      clearTimeout(timer);
    }
  }

  return async function readSize(src: string): Promise<RemoteSize | undefined> {
    for (let attempt = 0; ; attempt++) {
      const read = await inTurn(() => readOnce(src));
      if ('size' in read) {
        return read.size;
      }
      if (read.final || attempt === RETRY_AFTER_MS.length) {
        console.warn(
          `[starpod] Could not load the image ${src}, so pages do without an optimized copy: ${read.error}`
        );
        return undefined;
      }
      await new Promise((resolve) =>
        setTimeout(resolve, RETRY_AFTER_MS[attempt])
      );
    }
  };
}
