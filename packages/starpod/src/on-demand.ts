/**
 * What the layout needs from the network, read while the site builds and
 * bundled into the pages rendered on demand (the 404). They would otherwise
 * download and parse the whole feed on every cold start, and fail whenever
 * its host is down.
 */
import { inferRemoteSize } from 'astro/assets/utils/inferRemoteSize.js';

import { getCollections } from './lib/collections';
import type { RemoteSize } from './lib/remote-image';
import { readShow, type Show } from './lib/rss';
import type { StarpodConfig } from './utils/config';

export interface OnDemandData {
  show: Show;
  /** Whether any collection has episodes, so that /collections is built. */
  hasCollections: boolean;
  /** The show's artwork and the hosts' photos by URL; null when unreadable. */
  images: Record<string, RemoteSize | null>;
}

const READ_TIMEOUT_MS = 10_000;

async function readImage(src: string): Promise<RemoteSize | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const size = await Promise.race([
      inferRemoteSize(src, {
        domains: [],
        remotePatterns: [{ protocol: 'https' }, { protocol: 'http' }]
      }),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), READ_TIMEOUT_MS);
      })
    ]);
    return size && size.width > 0 && size.height > 0
      ? { width: size.width, height: size.height, format: size.format }
      : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function readOnDemandData(
  config: StarpodConfig
): Promise<OnDemandData> {
  const show = await readShow(config);
  const hasCollections = (await getCollections(config)).length > 0;
  const urls = [show.image, ...config.hosts.map((host) => host.img)].filter(
    (src): src is string => /^https?:\/\//i.test(src ?? '')
  );
  const images = await Promise.all(
    urls.map(async (src) => [src, await readImage(src)] as const)
  );
  return { show, hasCollections, images: Object.fromEntries(images) };
}
