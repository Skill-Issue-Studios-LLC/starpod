import { expect, test } from 'vitest';

import { episodesLeftBehind, sameTitle } from '../src/lib/new-feed';

const episodes = (...ids: string[]) => ids.map((id) => ({ id }));
const person = { id: 'mo', name: 'Mo', bio: '', photo: null, exceptions: {} };
const sponsor = { id: 'tea', name: 'Tea', url: 'https://tea.example', logo: null, episodes: [] };

test('a feed with every episode chosen by hand leaves none behind', () => {
  const draft = { people: [{ ...person, hosting: {}, exceptions: { a: 'absent' as const } }], sponsors: [{ ...sponsor, episodes: ['b'] }] };
  expect(episodesLeftBehind(draft, episodes('a', 'b'), episodes('a', 'b', 'c'))).toBe(0);
});

test('episodes chosen for people, runs and sponsors count once each', () => {
  const draft = {
    people: [{ ...person, hosting: { from: 'a', until: 'c' }, exceptions: { b: 'guest' as const } }],
    sponsors: [{ ...sponsor, episodes: ['b', 'd'] }]
  };
  expect(episodesLeftBehind(draft, episodes('a', 'b', 'c', 'd'), episodes('d', 'new-a', 'new-b'))).toBe(3);
});

test('an episode the old feed had dropped is not counted, unless that feed can’t be read', () => {
  const draft = { people: [], sponsors: [{ ...sponsor, episodes: ['gone', 'a'] }] };
  expect(episodesLeftBehind(draft, episodes('a'), episodes('b'))).toBe(1);
  expect(episodesLeftBehind(draft, [], episodes('b'))).toBe(2);
});

test('a title is the same show’s whatever its case and punctuation', () => {
  expect(sameTitle('Tea, Slowly!', 'tea slowly')).toBe(true);
  expect(sameTitle('Tea, Slowly', 'Coffee, Quickly')).toBe(false);
  expect(sameTitle('お茶の時間', '珈琲の時間')).toBe(false);
});
