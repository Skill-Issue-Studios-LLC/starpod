/**
 * What the layout needs from the network, read while the site builds and
 * bundled into the pages rendered on demand (the 404). They would otherwise
 * download and parse the whole feed on every cold start, and fail whenever
 * its host is down.
 */
import { inferRemoteSize } from 'astro/assets/utils/inferRemoteSize.js';

import { imageReader, type RemoteSize } from './lib/read-image';
import { readShow, type Show } from './lib/rss';
import type { StarpodConfig } from './utils/config';

export interface OnDemandData {
  show: Show;
  /** The show's artwork and the hosts' photos by URL; null when unreadable. */
  images: Record<string, RemoteSize | null>;
}

const readImage = imageReader((src) =>
  inferRemoteSize(src, {
    domains: [],
    remotePatterns: [{ protocol: 'https' }, { protocol: 'http' }]
  })
);

export async function readOnDemandData(
  config: StarpodConfig
): Promise<OnDemandData> {
  const show = await readShow(config);
  const urls = [show.image, ...config.hosts.map((host) => host.img)].filter(
    (src): src is string => /^https?:\/\//i.test(src ?? '')
  );
  const images = await Promise.all(
    urls.map(async (src) => [src, (await readImage(src)) ?? null] as const)
  );
  return { show, images: Object.fromEntries(images) };
}
