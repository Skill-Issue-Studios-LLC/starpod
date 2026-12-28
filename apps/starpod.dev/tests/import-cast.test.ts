import type { Cast } from 'starpod/cast';
import { expect, test } from 'vitest';

import { planImport, type SluggedEpisode } from '../scripts/import-cast-plan';
import type { Person } from '../src/server/cast';
import { hue, type ShowSettings } from '../src/server/model';
import { castFileOf } from '../src/server/site/cast-file';

// Eight episodes named by slug, as Turso names them. The feed names people on
// the last two alone, which the file doesn't list.
const both: SluggedEpisode['people'] = [
  { name: 'Robbie Wagner', role: 'host' },
  { name: 'Adam Argyle', role: 'host' }
];
const episodes: SluggedEpisode[] = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
  id: `id-${n}`,
  slug: `part-${n}`,
  title: `Part ${n}`,
  published: n,
  people: n === 7 ? [both[0], { name: 'Chuck', role: 'host' }] : n === 8 ? both : []
}));

const on = (n: number, hosts: string[], guests: string[] = []) => [
  ...hosts.map((personId) => ({ episode: `part-${n}`, personId, isHost: true })),
  ...guests.map((personId) => ({ episode: `part-${n}`, personId, isHost: false }))
];
const cast: Cast = {
  people: [
    { id: 'argyleink', name: 'Adam Argyle', img: 'adam.jpg' },
    { id: 'charles', name: 'Charles Carpenter', img: null },
    { id: 'jane', name: 'Jane', img: 'jane.jpg', bio: 'Guests.', url: 'https://jane.example' },
    { id: 'robbiethewagner', name: 'RobbieTheWagner', img: 'robbie.jpg' }
  ],
  appearances: [
    ...on(1, ['robbiethewagner', 'charles', 'argyleink']),
    ...on(2, ['robbiethewagner', 'charles'], ['argyleink', 'jane']),
    ...on(3, ['robbiethewagner', 'charles']),
    ...on(4, ['robbiethewagner', 'argyleink']),
    ...on(5, ['argyleink']),
    ...on(6, ['robbiethewagner', 'argyleink']),
    { episode: 'retitled', personId: 'jane', isHost: false }
  ],
  sponsors: [{ id: 'mail', name: 'Mail', url: 'https://mail.example', img: 'mail.svg' }],
  sponsorships: [
    { episode: 'part-4', sponsorId: 'mail', url: 'https://mail.example/4' },
    { episode: 'part-5', sponsorId: 'mail', url: null }
  ]
};

const person = (id: string, name: string, more: Partial<Person> = {}): Person => ({ id, name, bio: '', photo: null, exceptions: {}, ...more });
// What onboarding makes of the feed, and a producer the owner added.
const draft: ShowSettings = {
  blurb: 'b',
  description: 'd',
  people: [
    person('robbie-wagner', 'Robbie Wagner', { hosting: {}, photo: 'https://feed.example/robbie.jpg' }),
    person('adam-argyle', 'Adam Argyle', { hosting: {} }),
    person('pat', 'Pat Producer', { bio: 'Produces.' })
  ],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://feed.example/feed.xml',
  theme: { accent: hue(292), mode: 'system' },
  analytics: true
};

const plan = planImport({ draft, published: null }, cast, episodes);

test('runs, exceptions and the rest are worked out, and the owner’s own stay', () => {
  expect(plan.draft.people).toEqual([
    person('robbiethewagner', 'Robbie Wagner', { hosting: {}, photo: 'https://feed.example/robbie.jpg', exceptions: { 'id-5': 'absent' } }),
    // Off 7, as the feed has it.
    person('argyleink', 'Adam Argyle', { hosting: { from: 'id-4' }, exceptions: { 'id-1': 'host', 'id-2': 'guest', 'id-7': 'absent' } }),
    person('pat', 'Pat Producer', { bio: 'Produces.' }),
    person('charles', 'Charles Carpenter', { hosting: { until: 'id-3' } }),
    person('jane', 'Jane', { bio: 'Guests.', website: 'https://jane.example', exceptions: { 'id-2': 'guest' } })
  ]);
  expect(plan.pictures.map(({ id, img }) => [id, img])).toEqual([
    ['argyleink', 'adam.jpg'],
    ['jane', 'jane.jpg'],
    ['mail', 'mail.svg']
  ]);
  expect(plan.notes).toEqual([
    'RobbieTheWagner in the file is Robbie Wagner here, and keeps that name',
    'No episode in the feed for retitled: jane'
  ]);
});

test('the site shows each episode the file lists as the file does, links included', () => {
  const site = castFileOf(plan.draft.people, plan.draft.sponsors, episodes);
  const slugOf = new Map(episodes.map(({ id, slug }) => [id, slug]));
  const rows = (appearances: Cast['appearances']) =>
    appearances.map((a) => `${slugOf.get(a.episode) ?? a.episode} ${a.personId} ${a.isHost}`).sort();
  const listed = site.appearances.filter(({ episode }) => !['id-7', 'id-8'].includes(episode));
  expect(rows(listed)).toEqual(rows(cast.appearances.filter(({ episode }) => episode !== 'retitled')));
  expect(site.sponsorships).toEqual([
    { episode: 'id-4', sponsorId: 'mail', url: 'https://mail.example/4' },
    { episode: 'id-5', sponsorId: 'mail' }
  ]);
});

test('importing again changes nothing, whatever the owner has edited around it', () => {
  const again = planImport({ draft: plan.draft, published: null }, cast, episodes);
  expect(again.draft).toEqual(plan.draft);
  const edited: ShowSettings = {
    ...plan.draft,
    people: plan.draft.people.map((p) => (p.id === 'jane' ? { ...p, bio: 'Mine.', photo: 'https://blob.example/jane.jpg' } : p)),
    sponsors: plan.draft.sponsors.map((s) => ({ ...s, url: 'https://mail.example/mine', logo: 'https://blob.example/mail.svg' }))
  };
  expect(planImport({ draft: edited, published: null }, cast, episodes).draft).toEqual(edited);
});

test('someone already on the live site keeps their page’s address', () => {
  const live = planImport({ draft, published: draft }, cast, episodes);
  expect(live.draft.people.slice(0, 2).map(({ id }) => id)).toEqual(['robbie-wagner', 'adam-argyle']);
  expect(planImport({ draft: live.draft, published: draft }, cast, episodes).draft).toEqual(live.draft);
});
