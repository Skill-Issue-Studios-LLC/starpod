import { describe, expect, test } from 'vitest';

import { apexOf, parseDomain } from '../src/lib/domain-name';

const parse = (input: string) => parseDomain(input, 'starpod.dev');

describe('parseDomain', () => {
  test.each([
    ['myshow.fm', 'myshow.fm', 'www.myshow.fm'],
    ['  MyShow.FM  ', 'myshow.fm', 'www.myshow.fm'],
    ['https://www.myshow.fm/episodes?page=2#top', 'myshow.fm', 'www.myshow.fm'],
    ['http://user@myshow.fm:8080/', 'myshow.fm', 'www.myshow.fm'],
    ['myshow.fm.', 'myshow.fm', 'www.myshow.fm'],
    ['www.myshow.co.uk', 'myshow.co.uk', 'www.myshow.co.uk'],
    ['podcast.example.com', 'podcast.example.com', null],
    ['www.podcast.example.com', 'www.podcast.example.com', null],
    ['münchen.fm', 'xn--mnchen-3ya.fm', 'www.xn--mnchen-3ya.fm']
  ])('%s connects %s with www twin %s', (input, name, www) => {
    expect(parse(input)).toEqual({ ok: true, domain: { name, www } });
  });

  test.each([
    '',
    'myshow',
    'my show.fm',
    '-bad.fm',
    'bad-.fm',
    'myshow.f',
    'myshow.123'
  ])('refuses %j', (input) => {
    expect(parse(input).ok).toBe(false);
  });

  test('refuses the free address, which already works', () => {
    const result = parse('https://myshow.starpod.dev');
    expect(result).toEqual({
      ok: false,
      problem: expect.stringContaining('free starpod.dev address')
    });
  });
});

test('apexOf follows the public suffix list', () => {
  expect(apexOf('a.b.example.com')).toBe('example.com');
  expect(apexOf('podcast.example.co.uk')).toBe('example.co.uk');
  expect(apexOf('example.fm')).toBe('example.fm');
  expect(apexOf('podcast.example.co.id')).toBe('example.co.id');
});
