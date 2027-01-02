import { expect, test } from 'vitest';

import { episodesLeftBehind, runsLeftBehind, sameTitle } from '../src/lib/new-feed';

const episodes = (...ids: string[]) => ids.map((id) => ({ id }));
const person = { id: 'mo', name: 'Mo', bio: '', photo: null, exceptions: {} };
const sponsor = { id: 'tea', name: 'Tea', url: 'https://tea.example', logo: null, episodes: [] };

test('a feed with every episode chosen by hand leaves none behind', () => {
  const draft = { people: [{ ...person, hosting: {}, exceptions: { a: 'absent' as const } }], sponsors: [{ ...sponsor, episodes: ['b'] }] };
  expect(episodesLeftBehind(draft, episodes('a', 'b'), episodes('a', 'b', 'c'))).toBe(0);
});

test('episodes chosen for people and sponsors count once each', () => {
  const draft = {
    people: [{ ...person, hosting: { from: 'a', until: 'c' }, exceptions: { b: 'guest' as const, c: 'absent' as const } }],
    sponsors: [{ ...sponsor, episodes: ['b', 'd'] }]
  };
  expect(episodesLeftBehind(draft, episodes('a', 'b', 'c', 'd'), episodes('d', 'new-a', 'new-b'))).toBe(2);
});

test('episodes put in a collection, or kept out of one, are chosen too', () => {
  const collection = { slug: 'pots', title: 'Pots', episodes: ['a', 'b'], match: ['pot'], exclude: ['c'] };
  const draft = { people: [], sponsors: [{ ...sponsor, episodes: ['a'] }], collections: [collection] };
  expect(episodesLeftBehind(draft, episodes('a', 'b', 'c', 'd'), episodes('b', 'new-a'))).toBe(2);
});

test('an episode the old feed had dropped is not counted, unless that feed can’t be read', () => {
  const draft = { people: [], sponsors: [{ ...sponsor, episodes: ['gone', 'a'] }] };
  expect(episodesLeftBehind(draft, episodes('a'), episodes('b'))).toBe(1);
  expect(episodesLeftBehind(draft, [], episodes('b'))).toBe(2);
});

test('a run with an end the new feed lacks is left behind whole', () => {
  const run = (hosting?: { from?: string; until?: string }) => [{ ...person, hosting }];
  const before = episodes('a', 'b', 'c');
  const after = episodes('b', 'c', 'new-a');
  expect(runsLeftBehind(run({ from: 'a' }), before, after)).toHaveLength(1);
  expect(runsLeftBehind(run({ from: 'b', until: 'a' }), before, after)).toHaveLength(1);
  expect(runsLeftBehind(run({ from: 'b', until: 'c' }), before, after)).toEqual([]);
  expect(runsLeftBehind([...run({}), ...run()], before, after)).toEqual([]);
  // The old feed had dropped its start already, so it covered nothing; unread, nobody can tell.
  expect(runsLeftBehind(run({ from: 'gone' }), before, after)).toEqual([]);
  expect(runsLeftBehind(run({ from: 'gone' }), [], after)).toHaveLength(1);
});

test('a title is the same show’s whatever its case and punctuation', () => {
  expect(sameTitle('Tea, Slowly!', 'tea slowly')).toBe(true);
  expect(sameTitle('Tea, Slowly', 'Coffee, Quickly')).toBe(false);
  expect(sameTitle('お茶の時間', '珈琲の時間')).toBe(false);
  expect(sameTitle('कि', 'की')).toBe(false);
  expect(sameTitle('Caf\u00e9', 'Cafe\u0301')).toBe(true);
});
