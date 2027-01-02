import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import sharp from 'sharp';
import { beforeEach, expect, test, vi } from 'vitest';

import { storedImages, storeImages } from '../../hosted-site/stored-images.mjs';
import { NotPublic } from '../src/server/public-fetch';

// The hosted site's build: copies of the feed's images, and the cache that
// saves the next build from downloading them all again.
const DAY = 24 * 60 * 60_000;
let dir: string;
let cacheDir: string;
beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), 'starpod-images-'));
  dir = join(root, 'public');
  cacheDir = join(root, 'cache');
});

const picture = (width: number, color = 'red') =>
  sharp({ create: { width, height: width, channels: 3, background: color } }).png().toBuffer();

type Fetch = (url: string, options: { headers: Record<string, string> }) => Promise<Response>;
const store = async (urls: string[], fetchImage: Fetch, options: { now?: number; budgetMs?: number } = {}) => {
  const warn = vi.fn();
  const files = await storeImages({ urls, dir, cacheDir, fetchImage, warn, ...options });
  return { files, warnings: warn.mock.calls.map(([message]) => String(message)) };
};
const answer = (body: Buffer | string, init?: ResponseInit) =>
  new Response(typeof body === 'string' ? body : new Uint8Array(body), init);

test('an image is stored as WebP, no wider than a page asks for, and once however often it is listed', async () => {
  const big = await picture(2000);
  const small = await picture(100);
  const fetchImage = vi.fn<Fetch>(async (url) => answer(url.endsWith('big') ? big : small));
  const { files } = await store(['https://a.example/big', 'https://a.example/small', 'https://a.example/big'], fetchImage);
  expect(fetchImage).toHaveBeenCalledTimes(2);
  const sizeOf = async (url: string) => {
    const { format, width } = await sharp(join(dir, files.get(url)!)).metadata();
    return { format, width };
  };
  expect(await sizeOf('https://a.example/big')).toEqual({ format: 'webp', width: 1280 });
  expect(await sizeOf('https://a.example/small')).toEqual({ format: 'webp', width: 100 });
});

test('an image that can’t be stored is named in the log and left out, and the rest are stored', async () => {
  const good = await picture(10);
  const answers: Record<string, () => Response> = {
    good: () => answer(good),
    private: () => {
      throw new NotPublic('private is not a public address');
    },
    slow: () => {
      throw new DOMException('timed out', 'TimeoutError');
    },
    gone: () => answer('', { status: 404 }),
    page: () => answer('<html></html>', { headers: { 'content-type': 'image/png' } }),
    svg: () => answer('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'content-type': 'image/svg+xml' } }),
    broken: () => answer(good.subarray(0, 40))
  };
  const names = Object.keys(answers);
  const { files, warnings } = await store(
    names.map((name) => `https://a.example/${name}`),
    async (url) => answers[url.split('/').pop()!]()
  );
  expect([...files.keys()]).toEqual(['https://a.example/good']);
  expect(warnings).toHaveLength(names.length - 1);
  expect(readdirSync(dir)).toEqual([...files.values()]);
});

test('the next build downloads nothing for a day, then only what changed', async () => {
  const urls = ['https://a.example/same', 'https://a.example/new'];
  const red = await picture(10);
  const blue = await picture(10, 'blue');
  const first = await store(urls, async () => answer(red, { headers: { etag: '"1"' } }), { now: DAY });

  const unasked = vi.fn<Fetch>();
  expect((await store(urls, unasked, { now: DAY * 1.5 })).files).toEqual(first.files);
  expect(unasked).not.toHaveBeenCalled();

  const asked = vi.fn<Fetch>(async (url) => (url.endsWith('same') ? new Response(null, { status: 304 }) : answer(blue)));
  const later = await store(urls, asked, { now: DAY * 3 });
  expect(asked.mock.calls.map(([, { headers }]) => headers)).toEqual(Array(2).fill({ 'if-none-match': '"1"' }));
  expect(later.files.get(urls[0])).toBe(first.files.get(urls[0]));
  // Another picture is another file, so no cache serves the old one for it.
  expect(later.files.get(urls[1])).not.toBe(first.files.get(urls[1]));
});

test('a server that is down leaves the last copy in use, and an image no longer listed is let go', async () => {
  const [red, blue] = [await picture(10), await picture(10, 'blue')];
  const urls = ['https://a.example/red', 'https://a.example/blue'];
  const first = await store(urls, async (url) => answer(url.endsWith('red') ? red : blue), { now: DAY });
  const down = await store(urls.slice(0, 1), async () => answer('', { status: 503 }), { now: DAY * 3 });
  expect(down.files.get(urls[0])).toBe(first.files.get(urls[0]));
  expect(readdirSync(cacheDir).sort()).toEqual([first.files.get(urls[0]), 'index.json'].sort());
});

test('once the time for images is spent, the rest wait for the next build', async () => {
  const fetchImage = vi.fn<Fetch>();
  const { files, warnings } = await store(['https://a.example/late'], fetchImage, { budgetMs: 0 });
  expect(fetchImage).not.toHaveBeenCalled();
  expect(files.size).toBe(0);
  expect(warnings).toHaveLength(1);
});

test('addresses with the same picture share one whole file', async () => {
  const red = await picture(10);
  const urls = Array.from({ length: 30 }, (_, index) => `https://a.example/${index}`);
  const { files, warnings } = await store(urls, async () => answer(red));
  expect(warnings).toEqual([]);
  const [file, ...others] = new Set(files.values());
  expect(others).toEqual([]);
  expect((await sharp(join(dir, file)).metadata()).width).toBe(10);
  expect(readdirSync(cacheDir).sort()).toEqual([file, 'index.json'].sort());
});

test('a host that stops answering is soon left alone, and the others are still stored', async () => {
  const good = await picture(10);
  const fetchImage = vi.fn<Fetch>(async (url) => {
    if (url.startsWith('https://good.example')) return answer(good);
    await new Promise((resolve) => setTimeout(resolve, 10));
    throw new DOMException('timed out', 'TimeoutError');
  });
  const hung = Array.from({ length: 60 }, (_, index) => `https://hung.example/${index}`);
  const { files } = await store([...hung, 'https://good.example/a'], fetchImage);
  expect([...files.keys()]).toEqual(['https://good.example/a']);
  // Only those already asked when the first ones timed out.
  expect(fetchImage.mock.calls.length).toBeLessThan(20);
});

test('an http image with no copy shows the artwork, since an https page may not load it', async () => {
  const red = await picture(10);
  const root = pathToFileURL(`${dir}/`);
  let plugin: { load: (id: string) => string | undefined };
  const warn = vi.fn();
  await storedImages({
    urls: ['https://a.example/show', 'http://old.example/episode'],
    fetchImage: async (url: string) => (url.includes('old.example') ? answer('', { status: 404 }) : answer(red))
  }).hooks['astro:config:setup']({
    command: 'build',
    config: { root, publicDir: new URL('public/', root), build: { assets: '_astro' } },
    updateConfig: (update: { vite: { plugins: (typeof plugin)[] } }) => (plugin = update.vite.plugins[0]),
    logger: { info: vi.fn(), warn }
  } as never);
  const paths = JSON.parse(plugin!.load('\0virtual:stored-images')!.replace('export default ', ''));
  expect(paths['http://old.example/episode']).toBe(paths['https://a.example/show']);
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('pages show the artwork instead'));
});
