/**
 * Astro's `/_image` on the Node adapter, for the pages rendered on demand.
 * Starpod lets the build resize images from any host, since they come from
 * the feed. A running server resizes only the ones its own pages show, and
 * those of hosts the site names in `image.domains` or `image.remotePatterns`.
 */
import type { APIRoute } from 'astro';
import { GET as resize } from 'astro/assets/endpoint/node';
import { isRemoteAllowed } from 'astro/assets/utils';
import { getConfiguredImageService, imageConfig } from 'astro:assets';
import config from 'virtual:starpod/config';
import onDemand from 'virtual:starpod/on-demand';

import { remoteAddresses } from './lib/image-address';

const own = new Set(
  [
    ...Object.keys(onDemand?.images ?? {}),
    config.sponsor?.photo,
    config.sponsor?.cutout
  ].flatMap((src) => (src && URL.canParse(src) ? [new URL(src).href] : []))
);

const named = {
  domains: imageConfig.domains,
  remotePatterns: imageConfig.remotePatterns.filter(({ hostname }) => hostname)
};

export const GET: APIRoute = async (context) => {
  const service = await getConfiguredImageService();
  const url = new URL(context.request.url);
  // A service without parseURL is not a local one, which `resize` refuses.
  const asked =
    'parseURL' in service
      ? await service.parseURL(
          url,
          imageConfig as Parameters<typeof service.parseURL>[1],
          context.logger
        )
      : undefined;
  const refused = remoteAddresses(String(asked?.src ?? ''), url.origin).some(
    (src) => !own.has(src) && !isRemoteAllowed(src, named)
  );
  return refused
    ? new Response('Forbidden', { status: 403 })
    : resize(context);
};
