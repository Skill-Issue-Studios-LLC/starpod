import { describe, expect, it } from 'vitest';

import {
  isoDuration,
  metaDescription,
  pageTitle,
  seriesJsonLd,
  siteJsonLd,
  sitemapPage
} from 'starpod/src/lib/seo';
import type { Show } from 'starpod/src/lib/rss';
import type { StarpodConfig } from 'starpod/src/utils/config';

const show: Show = {
  title: 'Test Podcast',
  description: 'A test podcast',
  image: '/_astro/show.webp',
  link: 'https://example.com'
};

const config: StarpodConfig = {
  blurb: 'Test blurb',
  description: 'Test description',
  hosts: [
    {
      name: 'Host One',
      bio: 'Bio',
      twitter: 'https://x.com/one',
      website: 'https://one.example'
    },
    { name: 'Host Two', bio: 'Bio 2' }
  ],
  platforms: {
    apple: 'https://podcasts.apple.com/show',
    appleIdNumber: '123',
    spotify: 'https://open.spotify.com/show/x'
  },
  rssFeed: 'https://example.com/rss.xml'
};

describe('metaDescription', () => {
  it('keeps a short description whole, on one line', () => {
    expect(metaDescription('Two\n\nlines  here')).toBe('Two lines here');
  });

  it('cuts a long one at a word, under 160 characters', () => {
    const text = `${'word '.repeat(40)}end`;
    const result = metaDescription(text);

    expect(result.length).toBeLessThanOrEqual(158);
    expect(result).toMatch(/ word\.\.\.$/);
  });
});

describe('pageTitle', () => {
  it("adds the show's name", () => {
    expect(pageTitle('About', 'Test Podcast')).toBe('About - Test Podcast');
  });

  it('leaves a title that already names the show', () => {
    expect(pageTitle('Test Podcast', 'Test Podcast')).toBe('Test Podcast');
    expect(pageTitle('Ep - Test Podcast - Episode 1', 'Test Podcast')).toBe(
      'Ep - Test Podcast - Episode 1'
    );
  });
});

describe('isoDuration', () => {
  it('rounds fractional seconds', () => {
    expect(isoDuration(4375.600000000000364)).toBe('PT72M56S');
  });

  it('gives no duration for none', () => {
    expect(isoDuration(0)).toBeUndefined();
  });
});

describe('sitemapPage', () => {
  it('names a page as the site routes it, at the root', () => {
    expect(sitemapPage('https://show.example/first-episode', '/')).toBe(
      '/first-episode'
    );
    expect(sitemapPage('https://show.example/', '/')).toBe('/');
  });

  it('drops a non-root base and a trailing slash', () => {
    expect(
      sitemapPage('https://show.example/podcast/first-episode/', '/podcast')
    ).toBe('/first-episode');
    expect(sitemapPage('https://show.example/podcast/42', '/podcast/')).toBe(
      '/42'
    );
    expect(sitemapPage('https://show.example/podcast/', '/podcast')).toBe('/');
  });

  it('decodes the path', () => {
    expect(sitemapPage('https://show.example/caf%C3%A9', '/')).toBe('/café');
  });
});

describe('seriesJsonLd', () => {
  const series = seriesJsonLd(show, config, 'https://example.com/about');

  it('is the same show from any page', () => {
    expect(series).toMatchObject({
      '@id': 'https://example.com/#series',
      url: 'https://example.com/'
    });
  });

  it('gives the publisher its logo from the show artwork when present', () => {
    expect(series).toHaveProperty('publisher', {
      '@type': 'Organization',
      '@id': 'https://example.com/#publisher',
      name: 'Test Podcast',
      url: 'https://example.com/',
      logo: '/_astro/show.webp'
    });

    const withoutImage = seriesJsonLd(
      { ...show, image: undefined },
      config,
      'https://example.com/'
    );
    expect(withoutImage.publisher).not.toHaveProperty('logo');
  });

  it('links the platforms the show is on', () => {
    expect(series).toHaveProperty('sameAs', [
      'https://podcasts.apple.com/show',
      'https://open.spotify.com/show/x'
    ]);
  });

  it('credits the hosts as people', () => {
    expect(series).toHaveProperty('author', [
      {
        '@type': 'Person',
        name: 'Host One',
        sameAs: ['https://x.com/one', 'https://one.example']
      },
      { '@type': 'Person', name: 'Host Two' }
    ]);
  });

  it("says what the feed says the show is about, and nothing it doesn't", () => {
    const told = seriesJsonLd(
      { ...show, language: 'en-us', categories: ['Technology', 'Technology > Podcasting'] },
      config,
      'https://example.com/'
    );

    expect(told).toMatchObject({
      inLanguage: 'en-us',
      genre: ['Technology', 'Technology > Podcasting']
    });
    expect(series).not.toHaveProperty('inLanguage');
    expect(series).not.toHaveProperty('genre');
  });

  it('has no `about` holding the tagline, which is not a thing the show is about', () => {
    expect(series).not.toHaveProperty('about');
    expect(JSON.stringify(series)).not.toContain('Test blurb');
  });

  it('serializes to JSON that parses back', () => {
    expect(JSON.parse(JSON.stringify(series))).toEqual(series);
  });
});

describe('siteJsonLd', () => {
  const site = siteJsonLd(show, 'https://example.com/about');

  it('is the one website, and says it is about the show', () => {
    expect(site).toMatchObject({
      '@type': 'WebSite',
      '@id': 'https://example.com/#website',
      url: 'https://example.com/',
      name: 'Test Podcast',
      about: { '@id': 'https://example.com/#series' }
    });
  });

  it('gives the language only when the feed does', () => {
    expect(site).not.toHaveProperty('inLanguage');
    expect(siteJsonLd({ ...show, language: 'en-us' }, 'https://example.com/')).toHaveProperty(
      'inLanguage',
      'en-us'
    );
  });
});
