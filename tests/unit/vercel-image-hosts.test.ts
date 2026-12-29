// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  limitImageHosts,
  originPatterns,
  resizedOrigins
} from 'starpod/src/vercel-image-hosts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ANY_HOST = [{ protocol: 'https' }, { protocol: 'http' }];

let root: string;
let output: string;
let dist: string;
const logger = { info: vi.fn(), warn: vi.fn() };

const resized = (src: string) =>
  `/_vercel/image?url=${encodeURIComponent(src)}&w=640&q=75`;

async function limited(
  remotePatterns: Array<object>,
  images: Array<string> = []
) {
  const path = join(output, 'config.json');
  await writeFile(
    path,
    JSON.stringify({ version: 3, images: { sizes: [640], remotePatterns } })
  );
  await limitImageHosts(output, dist, images, logger as never);
  return JSON.parse(await readFile(path, 'utf8')).images;
}

/** Whether Vercel would resize `src`, matching as its Build Output API says. */
const allows = (
  { remotePatterns }: { remotePatterns: ReturnType<typeof originPatterns> },
  src: string
) => {
  const url = new URL(src);
  return remotePatterns.some(
    ({ protocol, hostname, port }) =>
      (!protocol || `${protocol}:` === url.protocol) &&
      (!hostname || new RegExp(hostname).test(url.hostname)) &&
      (port === undefined || port === url.port)
  );
};

beforeEach(async () => {
  vi.clearAllMocks();
  root = await mkdtemp(join(tmpdir(), 'starpod-images-'));
  output = join(root, '.vercel/output');
  dist = join(root, 'dist');
  await mkdir(output, { recursive: true });
  await mkdir(join(dist, 'api'), { recursive: true });
});

afterEach(() => rm(root, { recursive: true, force: true }));

describe('the hosts Vercel resizes images from', () => {
  it('are the ones the built pages and data use', async () => {
    await writeFile(
      join(dist, 'index.html'),
      `<img src="${resized('https://art.example/show.jpg').replaceAll('&', '&amp;')}"
        srcset="${resized('http://old.example:8080/a b.png')} 1x, ${resized('/_astro/local.png')} 2x">`
    );
    await writeFile(
      join(dist, 'api/palette.json'),
      JSON.stringify([{ image: resized('https://cdn.example/one.png?x=1&y=2') }])
    );
    const images = await limited(ANY_HOST, [
      'https://host.example/ada.jpg',
      'grace.jpg'
    ]);

    for (const src of [
      'https://art.example/another.jpg',
      'http://old.example:8080/b.png',
      'https://cdn.example/two.png',
      'https://host.example/ada.jpg'
    ]) {
      expect(allows(images, src), src).toBe(true);
    }
    for (const src of [
      'https://elsewhere.example/a.jpg',
      'https://art.example.elsewhere.example/a.jpg',
      'https://artxexample/a.jpg',
      'https://sub.art.example/a.jpg',
      'http://art.example/a.jpg'
    ]) {
      expect(allows(images, src), src).toBe(false);
    }
    expect(images.sizes).toEqual([640]);
  });

  it('include those the site names itself', async () => {
    const mine = { protocol: 'https', hostname: '^mine\\.example$' };
    const images = await limited([...ANY_HOST, mine], ['https://a.example/a.png']);
    expect(images.remotePatterns).toContainEqual(mine);
    expect(allows(images, 'https://a.example/b.png')).toBe(true);
    expect(allows(images, 'https://b.example/b.png')).toBe(false);
  });

  it('stay as the site wrote them when it names every one', async () => {
    const mine = [{ protocol: 'https', hostname: '^mine\\.example$' }];
    const images = await limited(mine, ['https://a.example/a.png']);
    expect(images.remotePatterns).toEqual(mine);
  });

  it('share patterns, so hundreds fit', async () => {
    const hosts = Array.from({ length: 400 }, (_, i) => `https://img${i}.example`);
    const images = await limited(ANY_HOST, hosts);
    expect(images.remotePatterns.length).toBeLessThanOrEqual(50);
    for (const { hostname } of images.remotePatterns) {
      expect(hostname.length).toBeLessThanOrEqual(250);
    }
    expect(hosts.every((host) => allows(images, `${host}/a.png`))).toBe(true);
    expect(allows(images, 'https://img400.example/a.png')).toBe(false);
  });

  it('are left open, with a warning, when there are too many to list', async () => {
    const hosts = Array.from({ length: 3000 }, (_, i) => `https://img${i}.example`);
    expect((await limited(ANY_HOST, hosts)).remotePatterns).toEqual(ANY_HOST);
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});

it('reads no host from a local image or a broken address', () => {
  expect(resizedOrigins(`${resized('/a.png')} ${resized('data:x')} /_vercel/image?url=%E0%A4%A&w=1`)).toEqual([]);
});
