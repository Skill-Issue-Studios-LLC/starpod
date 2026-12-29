// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

const resize = vi.hoisted(() => vi.fn(async () => new Response('resized')));
vi.mock('astro/assets/endpoint/node', () => ({ GET: resize }));
vi.mock('astro:assets', () => ({
  getConfiguredImageService: async () => ({
    parseURL: (url: URL) => ({ src: url.searchParams.get('href') })
  }),
  imageConfig: {
    domains: ['mine.example'],
    remotePatterns: [
      { protocol: 'https' },
      { protocol: 'http' },
      { protocol: 'https', hostname: '**.cdn.example' }
    ]
  }
}));
vi.mock('virtual:starpod/config', () => ({
  default: { sponsor: { photo: 'https://sponsor.example/photo.jpg', cutout: 'cutout.png' } }
}));
vi.mock('virtual:starpod/on-demand', () => ({
  default: { images: { 'https://art.example/show art.jpg': null } }
}));

const { GET } = await import('starpod/src/image-endpoint');

const status = async (href: string) => {
  const url = `https://show.example/_image?href=${encodeURIComponent(href)}&w=100`;
  const response = await GET({ request: new Request(url) } as never);
  return (response as Response).status;
};

beforeEach(() => resize.mockClear());

it.each([
  'https://art.example/show art.jpg',
  'https://sponsor.example/photo.jpg',
  'https://mine.example/any.jpg',
  'https://a.cdn.example/any.jpg',
  '/_astro/local.png'
])('resizes %s', async (href) => {
  expect(await status(href)).toBe(200);
  expect(resize).toHaveBeenCalledOnce();
});

it.each([
  'https://art.example/other.jpg',
  'https://elsewhere.example/a.jpg',
  '//elsewhere.example/a.jpg',
  '\\\\elsewhere.example/a.jpg',
  'https:/elsewhere.example/a.jpg',
  'http://127.0.0.1/a.jpg',
  'data:image/png;base64,AAAA'
])('refuses %s', async (href) => {
  expect(await status(href)).toBe(403);
  expect(resize).not.toHaveBeenCalled();
});
