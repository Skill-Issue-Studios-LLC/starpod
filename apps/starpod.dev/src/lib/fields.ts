// What the settings page works out from what you type: an icon from a link,
// Overcast from Apple, and which fields would stop the site building.
import type { NavLink } from 'starpod/config';
import { queryTerms } from 'starpod/src/components/explorer/query.ts';

import { currentHosts } from '../server/cast';
import type { FeedEpisode } from '../server/feed';
import type { ShowSettings } from '../server/model';

export type NavLinkIcon = NonNullable<NavLink['icon']>;

/** The icon a nav link gets unless you pick one. */
export function iconFor(href: string): NavLinkIcon {
  const url = href.trim().toLowerCase();
  if (url.startsWith('/')) return 'link';
  if (/patreon|ko-fi|buymeacoffee|memberful|supercast|donate|support|tip/.test(url)) return 'heart';
  if (/sponsor|advertis/.test(url)) return 'sponsor';
  if (/shop|store|merch|teespring|spring\.com|bonfire|cottonbureau/.test(url)) return 'store';
  return 'external';
}

/** The numeric id in an Apple Podcasts link, e.g. …/id1234567890. */
export const appleIdFrom = (url: string): string | undefined =>
  /podcasts\.apple\.com\/.*\bid(\d+)/.exec(url)?.[1];

export const overcastFor = (appleId: string) => `https://overcast.fm/itunes${appleId}`;

export type PlatformKey = 'apple' | 'spotify' | 'youtube' | 'overcast' | 'pocketCasts';

/**
 * Sets one platform link. An Apple link also sets the Apple id, and sets
 * Overcast too while Overcast is empty or was worked out from Apple.
 */
export function withPlatform(draft: ShowSettings, key: PlatformKey, value: string): ShowSettings {
  const platforms = { ...draft.platforms, [key]: value || undefined };
  if (key === 'apple') {
    const before = draft.platforms.appleIdNumber;
    const id = appleIdFrom(value);
    platforms.appleIdNumber = id;
    const derived = !draft.platforms.overcast || (before && draft.platforms.overcast === overcastFor(before));
    if (derived) platforms.overcast = id ? overcastFor(id) : undefined;
  }
  return { ...draft, platforms };
}

/** Why a web address will not work, or null. Empty is fine: fields are optional. */
export function urlProblem(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return 'Use a web address starting with https://';
    }
    return url.hostname.includes('.') ? null : 'That address is missing its domain, like .com';
  } catch {
    return 'Use a full web address starting with https://';
  }
}

/** Why words can't pick episodes by title, or null. Starpod's own rule: its search drops symbols. */
export const matchProblem = (words: string): string | null =>
  queryTerms(words).some((term) => term.length > 1 || term > '\x7f') ? null : 'Use a word of two or more letters or digits.';

export type Problem = { section: string; field: string; message: string };

const PLATFORMS = {
  apple: 'Apple Podcasts',
  spotify: 'Spotify',
  youtube: 'YouTube',
  overcast: 'Overcast',
  pocketCasts: 'Pocket Casts'
} as const;

/**
 * What would stop the draft building, in the words the settings page uses.
 * Mirrors Starpod's own config check so Publish can say what to fix.
 */
export function draftProblems(draft: ShowSettings, episodes: readonly FeedEpisode[] = []): Problem[] {
  const problems: Problem[] = [];
  if (!draft.blurb.trim()) {
    problems.push({ section: 'show', field: 'blurb', message: 'Add a tagline.' });
  }
  if (!draft.description.trim()) {
    problems.push({ section: 'show', field: 'description', message: 'Add a description.' });
  }
  const feed = draft.rssFeed.trim() ? urlProblem(draft.rssFeed) : 'add its address.';
  if (feed) {
    problems.push({ section: 'show', field: 'rssFeed', message: `Feed: ${feed}` });
  }
  for (const [key, name] of Object.entries(PLATFORMS)) {
    const message = urlProblem(draft.platforms[key as keyof typeof PLATFORMS]);
    if (message) problems.push({ section: 'listen', field: key, message: `${name}: ${message}` });
  }
  if (!currentHosts(draft.people).length) {
    problems.push({ section: 'people', field: 'people', message: 'Mark at least one person as a current host.' });
  }
  for (const person of draft.people) {
    const who = person.name.trim() || 'Someone';
    if (!person.name.trim()) {
      problems.push({ section: 'people', field: `people.${person.id}.name`, message: `${who} needs a name.` });
    }
    for (const key of ['website', 'twitter', 'github'] as const) {
      const message = urlProblem(person[key]);
      if (message) {
        problems.push({ section: 'people', field: `people.${person.id}.${key}`, message: `${who}: ${message}` });
      }
    }
  }
  for (const sponsor of draft.sponsors) {
    const who = sponsor.name.trim() || 'A sponsor';
    if (!sponsor.name.trim()) {
      problems.push({ section: 'sponsors', field: `sponsors.${sponsor.id}.name`, message: `${who} needs a name.` });
    }
    const message = sponsor.url.trim() ? urlProblem(sponsor.url) : 'add the link listeners should visit.';
    if (message) {
      problems.push({ section: 'sponsors', field: `sponsors.${sponsor.id}.url`, message: `${who}: ${message}` });
    }
    for (const [id, url] of Object.entries(sponsor.links ?? {})) {
      const episode = episodes.find((e) => e.id === id);
      // One the feed no longer has is never published. An empty list means the
      // feed could not be read.
      if (episodes.length && !episode) continue;
      const message = urlProblem(url);
      if (message) {
        problems.push({
          section: 'sponsors',
          field: `sponsors.${sponsor.id}.links.${id}`,
          message: `${who}’s link on ${episode ? `“${episode.title}”` : 'one episode'}: ${message}`
        });
      }
    }
  }
  for (const collection of draft.collections ?? []) {
    const who = collection.title.trim() || 'A collection';
    const field = `collections.${collection.slug}`;
    if (!collection.title.trim()) problems.push({ section: 'collections', field: `${field}.title`, message: `${who} needs a name.` });
    const message = collection.match?.map(matchProblem).find(Boolean);
    if (message) problems.push({ section: 'collections', field: `${field}.match`, message: `${who}, new episodes: ${message}` });
  }
  (draft.links ?? []).forEach((link, index) => {
    if (!link.label.trim() || !link.href.trim()) {
      problems.push({
        section: 'navigation',
        field: `links.${index}`,
        message: `Link ${index + 1} needs a label and an address.`
      });
    } else {
      // A path on the site itself, like /about, needs no checking.
      const local = link.href.startsWith('/') && !link.href.startsWith('//');
      const message = local ? null : urlProblem(link.href);
      if (message) {
        problems.push({ section: 'navigation', field: `links.${index}`, message: `${link.label}: ${message}` });
      }
    }
  });
  return problems;
}
