/**
 * Astro's getImage for artwork from the feed or the cast source. In a
 * build, getImage only plans a remote image's transform: Astro fetches the
 * image later, and one it cannot load (a dead link, a page that isn't an
 * image) fails the whole build. So a remote image is read here first, once
 * per URL, and one Astro cannot load is refused like any other getImage
 * error, for the caller to fall back, and so is an SVG, which Astro's image
 * service cannot convert to a raster format.
 *
 * Server-only.
 */
import { getImage, inferRemoteSize } from 'astro:assets';
import type { UnresolvedImageTransform } from 'astro';
import onDemand from 'virtual:starpod/on-demand';

const READ_TIMEOUT_MS = 10_000;
// An archive has hundreds of images. Read at once, they queue behind each
// other in the network and at their host while every timeout is running.
const MAX_READS = 32;
const RETRY_AFTER_MS = [500, 1500];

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

type Read = { size: RemoteSize } | { error: string; final?: boolean };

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
    const size = await Promise.race([inferRemoteSize(src), timeout]);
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

async function readSize(src: string): Promise<RemoteSize | undefined> {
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
}

const sizes = new Map<string, Promise<RemoteSize | undefined>>();

export type RemoteSize = { width: number; height: number; format: string };

const positive = (n: number) => Number.isFinite(n) && n > 0;

/**
 * A remote image's size and format (`svg`, `png`, ...), read once per URL
 * with retries; undefined, and named in the log, when Astro cannot load it
 * or it has no area (an SVG can say `width="0"`).
 */
export function remoteSize(src: string): Promise<RemoteSize | undefined> {
  if (onDemand && Object.hasOwn(onDemand.images, src)) {
    return Promise.resolve(onDemand.images[src] ?? undefined);
  }
  if (!sizes.has(src)) {
    sizes.set(src, readSize(src));
  }
  return sizes.get(src)!;
}

export async function getLoadableImage(options: UnresolvedImageTransform) {
  if (typeof options.src === 'string') {
    const size = await remoteSize(options.src);
    if (!size) {
      throw new Error(`Astro cannot load the image ${options.src}`);
    }
    if (size.format === 'svg') {
      throw new Error(`Astro cannot convert the SVG ${options.src}`);
    }
  }
  return getImage(options);
}

/**
 * A size scaled to at most `maxWidth` wide, never enlarged, keeping its
 * shape; neither side rounds below 1px, however wide or tall the image.
 */
export function fitWidth(
  size: { width: number; height: number },
  maxWidth: number
): { width: number; height: number } {
  const width = Math.max(1, Math.round(Math.min(maxWidth, size.width)));
  return {
    width,
    height: Math.max(1, Math.round((size.height * width) / size.width))
  };
}
