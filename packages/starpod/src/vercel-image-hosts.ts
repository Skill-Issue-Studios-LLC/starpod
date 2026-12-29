import { existsSync } from 'node:fs';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { AstroIntegrationLogger } from 'astro';

import { escapeRegex } from './vercel-md-negotiation.mjs';

/** An image pattern of Vercel's Build Output API: its hostname is a RegExp. */
interface ImagePattern {
  protocol?: 'http' | 'https';
  hostname?: string;
  port?: string;
}

// The files of a build that can name an image.
const TEXT_FILE = /\.(?:css|html|js|json|md|mjs|txt|xml)$/;

// An address Vercel resizes, up to the end of its `url` parameter.
const RESIZED = /\/_vercel\/image\?url=([^&"'\s<>)\\]+)/g;

// How many patterns are written at most, and how long one gets. Several
// hosts share a pattern, so a feed with hundreds of image hosts still fits.
const MAX_PATTERNS = 50;
const MAX_HOSTNAME = 250;

/** The remote images `text` asks Vercel to resize, as `https://host[:port]`. */
export function resizedOrigins(text: string): Array<string> {
  return [...text.matchAll(RESIZED)].flatMap(([, encoded]) => {
    try {
      const { origin, protocol } = new URL(decodeURIComponent(encoded!));
      return /^https?:$/.test(protocol) ? [origin] : [];
    } catch {
      // One of the site's own files, or not an address.
      return [];
    }
  });
}

/** Patterns that match `origins` and nothing else. */
export function originPatterns(origins: Iterable<string>): Array<ImagePattern> {
  const groups = new Map<string, Array<string>>();
  for (const origin of [...new Set(origins)].sort()) {
    const { protocol, port, hostname } = new URL(origin);
    const key = `${protocol.slice(0, -1)} ${port}`;
    groups.set(key, [
      ...(groups.get(key) ?? []),
      escapeRegex(hostname)
    ]);
  }
  return [...groups].flatMap(([key, hosts]) => {
    const [protocol, port] = key.split(' ') as ['http' | 'https', string];
    const packed: Array<string> = [];
    for (const host of hosts) {
      const last = packed.at(-1);
      if (last && last.length + host.length < MAX_HOSTNAME - 8) {
        packed[packed.length - 1] = `${last}|${host}`;
      } else {
        packed.push(host);
      }
    }
    return packed.map((names) => ({
      protocol,
      hostname: `^(?:${names})$`,
      ...(port && { port })
    }));
  });
}

async function originsIn(dir: string): Promise<Set<string>> {
  const origins = new Set<string>();
  for (const file of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (file.isFile() && TEXT_FILE.test(file.name)) {
      const text = await readFile(join(file.parentPath, file.name), 'utf8');
      for (const origin of resizedOrigins(text)) {
        origins.add(origin);
      }
    }
  }
  return origins;
}

/**
 * Vercel's image CDN resizes for any host a pattern lets through. A site's
 * image hosts come from its feed, so `astro.config.mjs` lets every host
 * through, and the build, which knows the images its pages use, narrows that
 * to their hosts here. Patterns that name a host are the site's own and stay.
 */
export async function limitImageHosts(
  outputDir: string,
  dir: string,
  images: Iterable<string>,
  logger: AstroIntegrationLogger
) {
  const path = join(outputDir, 'config.json');
  if (!existsSync(path)) {
    return;
  }
  const config = JSON.parse(await readFile(path, 'utf8'));
  const patterns: Array<ImagePattern> = config.images?.remotePatterns ?? [];
  const named = patterns.filter(({ hostname }) => hostname);
  if (named.length === patterns.length) {
    return;
  }
  const origins = await originsIn(dir);
  for (const image of images) {
    if (/^https?:\/\//i.test(image) && URL.canParse(image)) {
      origins.add(new URL(image).origin);
    }
  }
  const remotePatterns = [...named, ...originPatterns(origins)];
  if (remotePatterns.length > MAX_PATTERNS) {
    logger.warn(
      `The site's images are on ${origins.size} hosts, too many to list for Vercel, so its image CDN stays open to every host.`
    );
    return;
  }
  config.images.remotePatterns = remotePatterns;
  await writeFile(path, JSON.stringify(config, null, 2));
  logger.info(`Vercel resizes images from ${origins.size} hosts, the ones the site uses`);
}
