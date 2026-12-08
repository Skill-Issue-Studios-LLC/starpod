import { describe, expect, test } from 'vitest';

import {
  apexOf,
  labelOf,
  parseDomain,
  searchNames
} from '../src/lib/domain-name';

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

test('apexOf knows two-level suffixes', () => {
  expect(apexOf('a.b.example.com')).toBe('example.com');
  expect(apexOf('podcast.example.co.uk')).toBe('example.co.uk');
  expect(apexOf('example.fm')).toBe('example.fm');
});

test('labelOf turns a title into one label', () => {
  expect(labelOf('The Big Show!')).toBe('thebigshow');
  expect(labelOf('Café Talk')).toBe('cafetalk');
  expect(labelOf('--x--')).toBe('x');
});

describe('searchNames', () => {
  test('an empty box suggests the show slug at each ending', () => {
    expect(searchNames('', 'whiskey')).toEqual([
      'whiskey.com',
      'whiskey.fm',
      'whiskey.show',
      'whiskey.co',
      'whiskey.net',
      'whiskey.audio'
    ]);
  });

  test('a full name comes first, then its label elsewhere', () => {
    expect(searchNames('greatpod.io', 'whiskey').slice(0, 3)).toEqual([
      'greatpod.io',
      'greatpod.com',
      'greatpod.fm'
    ]);
  });

  test('a word searches that word', () => {
    expect(searchNames('Night Owls', 'whiskey')[0]).toBe('nightowls.com');
  });
});
