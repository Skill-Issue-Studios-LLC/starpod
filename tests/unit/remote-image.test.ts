import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getImage = vi.hoisted(() => vi.fn());

vi.mock('astro:assets', async (importOriginal) => {
  const assets = await importOriginal<typeof import('astro:assets')>();
  getImage.mockImplementation(assets.getImage);
  return { ...assets, getImage };
});

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40"/></svg>';

const ROUTES: Record<string, () => Response> = {
  'https://art.example/flat.svg': () =>
    new Response(
      '<svg xmlns="http://www.w3.org/2000/svg" width="0" height="40" viewBox="0 0 40 40"/>',
      { headers: { 'content-type': 'image/svg+xml' } }
    ),
  'https://art.example/face.svg': () =>
    new Response(SVG, { headers: { 'content-type': 'image/svg+xml' } }),
  'https://art.example/ep.png': () =>
    new Response(PNG, { headers: { 'content-type': 'image/png' } }),
  'https://art.example/moved.png': () =>
    new Response(null, {
      status: 307,
      headers: { location: 'https://s3.example/ep.png?signed=1' }
    }),
  'https://s3.example/ep.png?signed=1': () => new Response(PNG),
  'https://art.example/page.png': () =>
    new Response('<html>Moved</html>', {
      headers: { 'content-type': 'text/html' }
    })
};

// A host that answers a few requests at a time and queues the rest.
const SLOW_AT_ONCE = 10;
const SLOW_ANSWER_MS = 600;
const slowQueue: Array<() => void> = [];
let slowAnswering = 0;

async function slowAnswer() {
  if (slowAnswering === SLOW_AT_ONCE) {
    await new Promise<void>((resolve) => slowQueue.push(resolve));
  } else {
    slowAnswering++;
  }
  await new Promise((resolve) => setTimeout(resolve, SLOW_ANSWER_MS));
  const next = slowQueue.shift();
  if (next) {
    next();
  } else {
    slowAnswering--;
  }
}

const refusals = new Map<string, number>();
const unsteady = new Set<string>();

const fetchMock = vi.fn(async (request: Request) => {
  const { host } = new URL(request.url);
  if (host === 'stalled.example') {
    return new Promise<Response>(() => {});
  }
  if (host === 'unsteady.example' && !request.url.endsWith('/ep.png')) {
    if (request.url.endsWith('/refused.png')) {
      throw new TypeError('fetch failed');
    }
    // Only a first read stalls; its retries find nothing.
    if (unsteady.has(request.url)) {
      return new Response(null, { status: 404 });
    }
    unsteady.add(request.url);
    return new Promise<Response>(() => {});
  }
  if (host === 'slow.example') {
    await slowAnswer();
    return Object.defineProperty(new Response(PNG), 'url', {
      value: request.url
    });
  }
  if (host === 'flaky.example') {
    const refused = refusals.get(request.url) ?? 0;
    refusals.set(request.url, refused + 1);
    if (refused < 2) {
      throw new TypeError('fetch failed');
    }
    return Object.defineProperty(new Response(PNG), 'url', {
      value: request.url
    });
  }
  if (host === 'unsteady.example') {
    return Object.defineProperty(new Response(PNG), 'url', {
      value: request.url
    });
  }
  const response =
    ROUTES[request.url]?.() ?? new Response(null, { status: 404 });
  // A fetched response carries its URL, which Astro checks against the allowed hosts.
  return Object.defineProperty(response, 'url', { value: request.url });
});

async function optimize(url: string) {
  const { optimizeImage } =
    await import('starpod/src/lib/optimize-episode-image');
  return optimizeImage(url);
}

/** What a load settles on once its timeouts and retries have run. */
async function settled<T>(load: Promise<T>, withinMs = 10_000): Promise<T> {
  await vi.advanceTimersByTimeAsync(withinMs);
  return load;
}

const optimized = (url: string) => `/_image?href=${encodeURIComponent(url)}`;

describe('remote artwork', () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.resetModules();
    getImage.mockClear();
    fetchMock.mockClear();
    refusals.clear();
    unsteady.clear();
    vi.stubGlobal('fetch', fetchMock);
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Loaded before the clock is faked: a module loads in real time.
    await import('starpod/src/lib/remote-image');
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    warn.mockRestore();
  });

  it('is optimized when Astro can load it, through redirects too', async () => {
    expect(await settled(optimize('https://art.example/ep.png'))).toBe(
      '/_image?href=https%3A%2F%2Fart.example%2Fep.png'
    );
    expect(await settled(optimize('https://art.example/moved.png'))).toBe(
      '/_image?href=https%3A%2F%2Fart.example%2Fmoved.png'
    );
  });

  it('falls back to its own URL, never reaching Astro, when it is missing', async () => {
    expect(await settled(optimize('https://art.example/missing.png'))).toBe(
      'https://art.example/missing.png'
    );
    expect(getImage).not.toHaveBeenCalled();
  });

  it('falls back when the URL answers with something that is not an image', async () => {
    expect(await settled(optimize('https://art.example/page.png'))).toBe(
      'https://art.example/page.png'
    );
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(getImage).not.toHaveBeenCalled();
  });

  it("is left alone when it is the site's own copy already", async () => {
    expect(await optimize('/_astro/show.webp')).toBe('/_astro/show.webp');
    expect(warn).not.toHaveBeenCalled();
  });

  it('is optimized when a slow host takes a whole archive in turn', async () => {
    const urls = Array.from(
      { length: 260 },
      (_, index) => `https://slow.example/${index}.png`
    );
    expect(await settled(Promise.all(urls.map(optimize)), 60_000)).toEqual(
      urls.map(optimized)
    );
    expect(warn).not.toHaveBeenCalled();
  });

  it('is optimized when a read fails and a later one succeeds', async () => {
    const url = 'https://flaky.example/ep.png';
    expect(await settled(optimize(url))).toBe(optimized(url));
    expect(warn).not.toHaveBeenCalled();
  });

  it('names an image it gave up on, once', async () => {
    const url = 'https://art.example/missing.png';
    expect(await settled(Promise.all([optimize(url), optimize(url)]))).toEqual([
      url,
      url
    ]);
    expect(warn).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(url));
  });

  it('falls back within 21s when a host stalls for a whole archive', async () => {
    const urls = Array.from(
      { length: 260 },
      (_, index) => `https://stalled.example/${index}.png`
    );
    expect(await settled(Promise.all(urls.map(optimize)), 21_000)).toEqual(
      urls
    );
    expect(getImage).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(urls.length);
  });

  it('is optimized without waiting for another host that stalls', async () => {
    const stalled = Array.from({ length: 64 }, (_, index) =>
      optimize(`https://stalled.example/${index}.png`)
    );
    const url = 'https://art.example/ep.png';
    expect(await settled(optimize(url), 100)).toBe(optimized(url));
    await settled(Promise.all(stalled), 30_000);
  });

  it('is still read from a host that fails between its timeouts', async () => {
    const host = 'https://unsteady.example';
    const stalled = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) =>
        optimize(`${host}/stalled-${from + index}.png`)
      );
    const first = stalled(0, 31);
    await vi.advanceTimersByTimeAsync(10_000);
    // Refused between the 31st timeout and the next.
    const refused = optimize(`${host}/refused.png`);
    await vi.advanceTimersByTimeAsync(100);
    const last = stalled(31, 1);
    const url = `${host}/ep.png`;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await settled(optimize(url), 100)).toBe(optimized(url));
    await settled(Promise.all([...first, refused, ...last]), 90_000);
  });

  it('falls back to its own URL, never reaching Astro, when it is an SVG', async () => {
    expect(await settled(optimize('https://art.example/face.svg'))).toBe(
      'https://art.example/face.svg'
    );
    expect(getImage).not.toHaveBeenCalled();
  });

  it('is fetched once however many times a build asks for it', async () => {
    const { optimizeImage } =
      await import('starpod/src/lib/optimize-episode-image');
    await settled(
      Promise.all([
        optimizeImage('https://art.example/ep.png'),
        optimizeImage('https://art.example/ep.png', {
          width: 960,
          height: 960
        }),
        optimizeImage('https://art.example/missing.png'),
        optimizeImage('https://art.example/missing.png')
      ])
    );
    const reads = fetchMock.mock.calls.map(([request]) => request.url);
    expect(reads.filter((url) => url.endsWith('/ep.png'))).toHaveLength(1);
    expect(reads.filter((url) => url.endsWith('/missing.png'))).toHaveLength(3);
    expect(getImage).toHaveBeenCalledTimes(2);
  });

  it('comes with a srcset at the widths asked for', async () => {
    const { optimizeImageSet } =
      await import('starpod/src/lib/optimize-episode-image');
    const art = await settled(
      optimizeImageSet('https://art.example/ep.png', {
        width: 960,
        height: 960,
        widths: [320, 640, 960]
      })
    );
    expect(art?.src).toBe('/_image?href=https%3A%2F%2Fart.example%2Fep.png');
    expect(getImage).toHaveBeenCalledWith(
      expect.objectContaining({ widths: [320, 640, 960] })
    );
    expect(
      await settled(
        optimizeImageSet('https://art.example/missing.png', {
          widths: [320]
        })
      )
    ).toEqual({ src: 'https://art.example/missing.png' });
  });
});

describe('a face from a URL', () => {
  beforeEach(() => {
    vi.resetModules();
    getImage.mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function face(url: string) {
    const { faceOf } = await import('starpod/src/lib/people');
    return faceOf(url, 40);
  }

  it('is WebP from a raster image', async () => {
    expect(await face('https://art.example/ep.png')).toBe(
      '/_image?href=https%3A%2F%2Fart.example%2Fep.png'
    );
    expect(getImage).toHaveBeenCalledWith(
      expect.objectContaining({ format: 'webp', quality: 75 })
    );
  });

  it('is an SVG as it is, never converted', async () => {
    expect(await face('https://art.example/face.svg')).toBe(
      'https://art.example/face.svg'
    );
    expect(getImage).not.toHaveBeenCalled();
  });

  it('has no size, like a missing image, when it is 0 wide', async () => {
    const { remoteSize } = await import('starpod/src/lib/remote-image');
    expect(await remoteSize('https://art.example/flat.svg')).toBeUndefined();
    expect(await remoteSize('https://art.example/face.svg')).toMatchObject({
      width: 40,
      height: 40
    });
  });
});

describe('fitWidth', () => {
  it('scales down to the widest allowed, keeping the shape', async () => {
    const { fitWidth } = await import('starpod/src/lib/remote-image');
    expect(fitWidth({ width: 1920, height: 1080 }, 960)).toEqual({
      width: 960,
      height: 540
    });
  });

  it('never enlarges', async () => {
    const { fitWidth } = await import('starpod/src/lib/remote-image');
    expect(fitWidth({ width: 400, height: 300 }, 960)).toEqual({
      width: 400,
      height: 300
    });
  });

  it('never rounds a very wide image to no height', async () => {
    const { fitWidth } = await import('starpod/src/lib/remote-image');
    expect(fitWidth({ width: 20_000, height: 5 }, 960)).toEqual({
      width: 960,
      height: 1
    });
  });
});
