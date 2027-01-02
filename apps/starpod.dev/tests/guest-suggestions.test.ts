import { describe, expect, test } from 'vitest';

import { findGuests, notYetOn } from '../src/lib/guest-suggestions';
import { sameSettings } from '../src/lib/same-settings';
import type { Person } from '../src/server/cast';
import { type NotedEpisode, parseEpisodes } from '../src/server/feed';
import { hue, type ShowSettings, ShowSettingsSchema } from '../src/server/model';
import { castFileOf } from '../src/server/site/cast-file';
import { siteFiles } from '../src/server/site/files';
import * as v from 'valibot';

const show = { title: 'Slow Tea', author: 'Mo Leaf', description: 'Mo Leaf and Pat Steep talk tea.', people: [] };
const episode = (title: string, notes = '', id = title): NotedEpisode => ({ id, title, notes, published: 0, people: [] });
const namesIn = (title: string, notes = '') => findGuests(show, [episode(title, notes)]).map(({ name }) => name);

describe('who a title or its notes name', () => {
  // Titles and notes as real feeds write them.
  test.each([
    ['Owls as Therapists with Emily Nichols', 'Emily Nichols watches owls.', ['Emily Nichols']],
    ['Ep 34: Finding a Role for Fathers with Dr. Darby Saxbe', 'Darby Saxbe studies fathers.', ['Darby Saxbe']],
    ['5 Questions w/Jim Shockey', '', ['Jim Shockey']],
    ['Mean Girls (2004) feat. Josh Boerman!', '', ['Josh Boerman']],
    ['Marvel Diva Down (feat. Josh Cornillon & Holly Raymond) — Part Two', '', ['Josh Cornillon', 'Holly Raymond']],
    ['Podcast Interview mit Verena König: Traumatherapeutin', 'Verena König im Gespräch.', ['Verena König']],
    ['#365 Kyle Vowinkel - Inside the FBI', 'Kyle Vowinkel shares what he saw.', ['Kyle Vowinkel']],
    ['Should NASA Lead? | Mark Montgomery', 'Frank talks to Mark Montgomery.', ['Mark Montgomery']],
    ['Glowing Skin', 'We’re joined by Dr. Thivi Maruthappu, Consultant Dermatologist.', ['Thivi Maruthappu']],
    ['Cannabis at the Bedside', 'Today we sit down with nurse and author Meagan O’Neil to unpack it.', ['Meagan O’Neil']],
    ['An Artisan', 'Michael Brophy, president of a college, joins us.', ['Michael Brophy']],
    ['Heritage', 'I talk to Bob van den Oord about hotels.', ['Bob van den Oord']],
    ['Night birds', 'In this episode, we talk to Emily Nichols about owls.', ['Emily Nichols']],
    ['Night birds', 'This week we are joined by Emily Nichols.', ['Emily Nichols']],
    ['Night birds', 'Another week, another guest: Emily Nichols.', ['Emily Nichols']],
    ['Emily Nichols: Owls', 'In this episode, we talk to Emily Nichols about owls.', ['Emily Nichols']]
  ])('%s', (title, notes, expected) => {
    expect(namesIn(title, notes)).toEqual(expected);
  });

  test.each([
    ['nobody', 'What is oolong?', 'A plain episode about leaves.'],
    ['the show’s own', 'Kettles with Pat Steep', 'Mo Leaf talks to Pat Steep.'],
    ['who the episode is about', 'Salvador Dalí', 'Salvador Dalí is one of the great painters.'],
    ['whose case it is', 'The murder of Laura Palmer', 'The case of Laura Palmer, twenty years on.'],
    ['someone’s things', 'The draft', 'Guests ask about Mike McCarthy’s future.'],
    ['ordinary words', 'Held Together With Baling Wire', 'All it took was wire, and some baling.'],
    ['a team', 'Upsets', 'We are joined by Las Vegas Raiders GM Tom.'],
    ['a sentence that goes on', 'Outrage as Pat Sides With Randy Orton and Leaves', ''],
    ['a first name alone', 'Online safety', 'We loved speaking with Dr Martha about it.'],
    ['last week’s guest', 'Leftovers', 'In last week’s episode we talked to Joost Bakker.'],
    ['a guest of someone else’s', 'Leftovers', 'Hear her interview with Joost Bakker.'],
    ['a trailer', 'Introducing Deep Steep with Emily Nichols', 'Emily Nichols hosts.']
  ])('leaves out %s', (_, title, notes) => {
    expect(namesIn(title, notes)).toEqual([]);
  });

  test('someone on much of the show is no guest', () => {
    const weekly = Array.from({ length: 10 }, (_, n) => episode(`Week ${n} with Emily Nichols`, 'Emily Nichols is here.'));
    expect(findGuests(show, weekly)).toEqual([]);
    const others = Array.from({ length: 50 }, (_, n) => episode(`Tea ${n}`));
    expect(findGuests(show, [...others, ...weekly.slice(0, 5)])).toMatchObject([{ name: 'Emily Nichols' }]);
  });
});

test('a guest is listed once, with every episode, newest first, and the words that name them', () => {
  const notes = `Welcome back. ${'We drank a lot. '.repeat(6)}Then we talk to Emily Nichols about owls and why they matter. ${'More tea followed. '.repeat(9)}`;
  const [guest, ...rest] = findGuests(show, [episode('Owls with Dr Emily Nichols', 'Emily Nichols!', 'a'), episode('Birds', notes, 'b')]);
  expect(rest).toEqual([]);
  expect(guest).toEqual({
    name: 'Emily Nichols',
    episodes: [
      { id: 'b', words: expect.stringMatching(/^….*Then we talk to Emily Nichols about owls and why they matter\..*…$/) },
      { id: 'a' }
    ]
  });
});

test('the notes are read as plain text, from whichever tag has the most', () => {
  const [first] = parseEpisodes(`<rss><channel><title>T</title><item><guid>a</guid><title>Owls</title>
    <description>Short.</description><itunes:summary>Shorter</itunes:summary>
    <content:encoded><![CDATA[<p>With&nbsp;<b>Emily</b> &amp; Jo&rsquo;s owl</p><p>${'long '.repeat(900)}</p>]]></content:encoded>
  </item></channel></rss>`);
  expect(first.notes).toMatch(/^With Emily & Jo’s owl long long/);
  expect(first.notes.length).toBeLessThanOrEqual(1500);
});

const person = (name: string, more: Partial<Person> = {}): Person => ({ id: name, name, bio: '', photo: null, exceptions: {}, ...more });

test('people on the show are left out however they’re spelled, and tagged guests on the episodes that tag them', () => {
  const guest = (name: string) => ({ name, episodes: [{ id: 'b' }, { id: 'a' }] });
  const episodes = [
    { ...episode('A', '', 'a'), people: [{ name: 'Umar Farouk', role: 'guest' }] },
    episode('B', '', 'b')
  ];
  expect(
    notYetOn(['Robbie Steep', 'Casey Archer', 'Umar Farouk', 'Ines Carvalho'].map(guest), [person('Rob Steep', { hosting: {} }), person('casey archer')], episodes)
  ).toEqual([{ name: 'Umar Farouk', episodes: [{ id: 'b' }] }, guest('Ines Carvalho')]);
});

test('someone the feed tags goes by the tag’s spelling, so that adding them makes one person', () => {
  const episodes = [
    { ...episode('A', '', 'a'), people: [{ name: 'Jen Lee', role: 'guest' }] },
    episode('B', '', 'b'),
    episode('C', '', 'c')
  ];
  const [suggested, ...rest] = notYetOn(
    [
      { name: 'Jennifer Lee', episodes: [{ id: 'c' }, { id: 'a' }] },
      { name: 'Jen Lee', episodes: [{ id: 'b' }] }
    ],
    [],
    episodes
  );
  expect(rest).toEqual([]);
  expect(suggested).toEqual({ name: 'Jen Lee', episodes: [{ id: 'c' }, { id: 'b' }] });
  const added = person(suggested!.name, { exceptions: { b: 'guest', c: 'guest' } });
  expect(castFileOf([added], [], episodes).people).toHaveLength(1);
});

test('someone on the show under a title isn’t suggested without it', () => {
  const guest = { name: 'Emily Nichols', episodes: [{ id: 'a' }] };
  expect(notYetOn([guest], [person('Dr. Emily Nichols')], [episode('A', '', 'a')])).toEqual([]);
});

test('a show with a thousand guests is checked in no time', { timeout: 60_000 }, () => {
  const letter = (n: number) => String.fromCharCode(97 + (n % 26));
  const nameOf = (n: number) => `${letter(n).toUpperCase()}${letter(n / 26)}${letter(n / 7)}n ${letter(n / 3).toUpperCase()}${letter(n)}${letter(n / 26)}son`;
  const episodes = Array.from({ length: 1000 }, (_, n) => ({
    ...episode(`${n}`),
    people: n % 2 ? [{ name: nameOf(n), role: 'guest' }] : []
  }));
  const found = episodes.map(({ id }, n) => ({ name: nameOf(n), episodes: [{ id }] }));
  const start = performance.now();
  expect(notYetOn(found, [], episodes)).toHaveLength(500);
  expect(performance.now() - start).toBeLessThan(500);
});

test('a name turned down is kept with the settings, and changes nothing about the site', () => {
  const settings: ShowSettings = {
    blurb: 'Tea.',
    description: 'Tea, slowly.',
    people: [person('Mo Leaf', { hosting: {} })],
    sponsors: [],
    platforms: {},
    rssFeed: 'https://example.com/feed.xml',
    theme: { accent: hue(292), mode: 'system' },
    analytics: true
  };
  const after = v.parse(ShowSettingsSchema, { ...settings, notGuests: ['Laura Palmer'] });
  expect(after.notGuests).toEqual(['Laura Palmer']);
  expect(sameSettings(settings, after)).toBe(true);
  const built = (from: ShowSettings) => siteFiles({ url: 'https://tea.starpod.studio', contactToken: 'token' }, from, []);
  expect(built(after)).toEqual(built(settings));
});
