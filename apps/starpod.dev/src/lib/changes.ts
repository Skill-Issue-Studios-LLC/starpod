// What publishing would change: the draft against what is live, in the
// words the settings page uses for each field.
import type { ShowSettings } from '../server/model';

type Person = ShowSettings['people'][number];
type Sponsor = ShowSettings['sponsors'][number];
type Collection = NonNullable<ShowSettings['collections']>[number];

const PLATFORMS = [
  ['apple', 'Apple Podcasts link'],
  ['spotify', 'Spotify link'],
  ['youtube', 'YouTube link'],
  ['overcast', 'Overcast link'],
  ['pocketCasts', 'Pocket Casts link']
] as const;

const PERSON_FIELDS = [
  ['name', 'name'],
  ['bio', 'bio'],
  ['photo', 'photo'],
  ['website', 'website'],
  ['twitter', 'X link'],
  ['github', 'GitHub link']
] as const;

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/** Added, removed and edited entries of a list kept by id. */
function listChanges<T extends { id: string; name: string }>(
  before: T[],
  after: T[],
  noun: string,
  plural: string,
  edits: (old: T, now: T) => string[]
): string[] {
  const was = new Map(before.map((item) => [item.id, item]));
  const now = new Set(after.map((item) => item.id));
  const out: string[] = [];
  for (const item of after) {
    const old = was.get(item.id);
    out.push(...(old ? edits(old, item) : [`Added ${item.name || `a ${noun}`}`]));
  }
  for (const item of before) {
    if (!now.has(item.id)) out.push(`Removed ${item.name || `a ${noun}`}`);
  }
  const order = (items: T[]) => items.filter((item) => was.has(item.id) && now.has(item.id)).map((i) => i.id);
  if (!same(order(before), order(after))) out.push(`Order of ${plural}`);
  return out;
}

const personEdits = (old: Person, now: Person) => [
  ...PERSON_FIELDS.filter(([key]) => !same(old[key], now[key])).map(([, label]) => `${now.name}’s ${label}`),
  ...(same(old.hosting, now.hosting) && same(old.exceptions, now.exceptions) ? [] : [`${now.name}’s episodes`])
];

const sortedLinks = ({ links = {} }: Sponsor) => Object.entries(links).sort(([a], [b]) => (a < b ? -1 : 1));

const sponsorEdits = (old: Sponsor, now: Sponsor) => [
  ...(old.name !== now.name ? [`${now.name}’s name`] : []),
  ...(old.url !== now.url ? [`${now.name}’s link`] : []),
  ...(old.logo !== now.logo ? [`${now.name}’s logo`] : []),
  ...(same([...old.episodes].sort(), [...now.episodes].sort()) ? [] : [`${now.name}’s episodes`]),
  ...(same(sortedLinks(old), sortedLinks(now)) ? [] : [`${now.name}’s links on episodes`])
];

const collectionEdits = (old: Collection, now: Collection) => [
  ...(old.title !== now.title ? [`${now.title}’s name`] : []),
  ...((old.intro ?? '') !== (now.intro ?? '') ? [`${now.title}’s intro`] : []),
  ...(same(old.episodes, now.episodes) && same(old.match, now.match) && same(old.exclude ?? [], now.exclude ?? []) ? [] : [`${now.title}’s episodes`])
];
const named = (collections: Collection[] = []) => collections.map((c) => ({ ...c, id: c.slug, name: c.title }));

/** Each change from `before` to `after`, as a short label. */
export function changes(before: ShowSettings, after: ShowSettings): string[] {
  const out: string[] = [];
  if (before.blurb !== after.blurb) out.push('Tagline');
  if (before.description !== after.description) out.push('Description');
  if (before.theme.accent !== after.theme.accent) out.push('Accent color');
  if (before.theme.mode !== after.theme.mode) out.push('Light or dark');
  for (const [key, label] of PLATFORMS) {
    if (!same(before.platforms[key], after.platforms[key])) out.push(label);
  }
  out.push(...listChanges(before.people, after.people, 'person', 'people', personEdits));
  out.push(...listChanges(before.sponsors, after.sponsors, 'sponsor', 'sponsors', sponsorEdits));
  out.push(...listChanges(named(before.collections), named(after.collections), 'collection', 'collections', collectionEdits));
  if (!same(before.links ?? [], after.links ?? [])) out.push('Navigation links');
  if (before.analytics !== after.analytics) out.push('Analytics');
  if (before.rssFeed !== after.rssFeed) out.push('Feed address');
  return out;
}
