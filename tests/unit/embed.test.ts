import { afterEach, describe, expect, it, vi } from 'vitest';

import { embedCode, readEmbedQuery, stretchOf } from 'starpod/src/lib/embed';

describe('readEmbedQuery', () => {
  it.each([
    ['?episode=a-talk', { slug: 'a-talk' }],
    ['?episode=a-talk&t=754', { slug: 'a-talk', start: 754 }],
    ['?episode=a-talk&t=12:34&end=13m10s', { slug: 'a-talk', start: 754, end: 790 }],
    // An end alone is no clip, as on the episode's page.
    ['?episode=a-talk&end=30', { slug: 'a-talk' }],
    // An end that isn't after the start leaves the moment.
    ['?episode=a-talk&t=754&end=754', { slug: 'a-talk', start: 754 }],
    ['?episode=a-talk&t=754&end=20', { slug: 'a-talk', start: 754 }]
  ])('reads %s', (search, expected) => {
    expect(readEmbedQuery(search)).toEqual(expected);
  });

  it.each([
    '',
    '?t=30',
    '?episode=',
    '?episode=%20',
    '?episode=../palette',
    '?episode=..%5Cpalette'
  ])('needs an episode (%s)', (search) => {
    expect(readEmbedQuery(search)).toBeUndefined();
  });

  it.each(['-5', 'NaN', 'Infinity', '1e9', '0x10', '9'.repeat(400), '<b>', ' ', ''])(
    'leaves out the time %s',
    (time) => {
      const search = new URLSearchParams({ episode: 'a-talk', t: time, end: time });
      expect(readEmbedQuery(`?${search}`)).toEqual({ slug: 'a-talk' });
    }
  );
});

describe('stretchOf', () => {
  it('covers the whole episode, opened at the moment', () => {
    expect(stretchOf({}, 600)).toEqual({ from: 0, to: 600, at: 0, clip: false });
    expect(stretchOf({ start: 90 }, 600)).toEqual({ from: 0, to: 600, at: 90, clip: false });
  });

  it('covers only a clip', () => {
    expect(stretchOf({ start: 90, end: 120 }, 600)).toEqual({ from: 90, to: 120, at: 90, clip: true });
  });

  it("takes the link's word over the feed's duration, which can be short of the file", () => {
    expect(stretchOf({ start: 590, end: 700 }, 600)).toEqual({ from: 590, to: 700, at: 590, clip: true });
    expect(stretchOf({ start: 650, end: 700 }, 600)).toEqual({ from: 650, to: 700, at: 650, clip: true });
    expect(stretchOf({ start: 650 }, 600)).toEqual({ from: 0, to: 0, at: 650, clip: false });
  });

  it('takes the link at its word when the feed gives no duration', () => {
    expect(stretchOf({ start: 90, end: 120 }, 0)).toEqual({ from: 90, to: 120, at: 90, clip: true });
    expect(stretchOf({ start: 90 }, 0)).toEqual({ from: 0, to: 0, at: 90, clip: false });
  });
});

describe('embedCode', () => {
  afterEach(() => vi.unstubAllEnvs());

  const frame = (slug: string, start: number | undefined, title: string) => {
    const box = document.createElement('div');
    box.innerHTML = embedCode('https://show.example', { slug, start }, title);
    return box.firstElementChild as HTMLIFrameElement;
  };

  it('is a frame of the player at the moment, whatever the title holds', () => {
    const title = 'Tabs & "Spaces" <again> - The Show';
    const { height, src, title: named } = frame('a-talk', 754.8, title);
    expect(readEmbedQuery(new URL(src).search)).toEqual({ slug: 'a-talk', start: 754 });
    expect(named).toBe(title);
    expect(height).toBe('280');
  });

  it('is shorter without a time, which has no words to show', () => {
    const { height, src } = frame('a-talk', 0, 'A talk');
    expect(src).toBe('https://show.example/embed?episode=a-talk');
    expect(height).toBe('160');
  });

  it.each(['/podcast', '/podcast/'])('frames the player of a site under %s', (base) => {
    vi.stubEnv('BASE_URL', base);
    expect(frame('a-talk', 0, 'A talk').src).toBe(
      'https://show.example/podcast/embed?episode=a-talk'
    );
  });
});
