import type { Cast } from 'starpod/cast';
import { personLink } from 'starpod/src/lib/person-link.ts';

import { castOf, type Person, personId, type Sponsor, sponsorLinkOn, sponsorsOf } from '../cast';
import type { FeedEpisode } from '../feed';

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The first http(s) address, since a person in the cast has one link. */
const linkOf = (...urls: Array<string | undefined>) =>
  urls.map((url) => personLink(url)?.href).find(Boolean);

/**
 * The site's cast.json: every episode's people and sponsors, worked out from
 * the show's people (their runs and exceptions) and the feed. Where the
 * show's people say nothing about someone on an episode, the episode's own
 * `<podcast:person>` tags add them; where they say someone was absent, the
 * tags do not bring them back. Feed people the show has no record of are
 * added as people of their own.
 */
export function castFileOf(
  people: readonly Person[],
  sponsors: readonly Sponsor[],
  episodes: readonly FeedEpisode[]
): Cast {
  const ids = episodes.map((episode) => episode.id);
  const cast = castOf(people, ids);
  const extra = new Map<string, Cast['people'][number]>();
  const taken = new Set(people.map((person) => person.id));

  const appearances = episodes.flatMap((episode) => {
    const listed = cast.get(episode.id) ?? [];
    const fromFeed = episode.people.flatMap((tag) => {
      const known = people.find((person) => sameName(person.name, tag.name));
      if (known) {
        const decided = listed.some((m) => m.personId === known.id) || known.exceptions[episode.id] === 'absent';
        return decided ? [] : [{ personId: known.id, isHost: tag.role === 'host' }];
      }
      let record = [...extra.values()].find((p) => sameName(p.name, tag.name));
      if (!record) {
        record = { id: personId(tag.name, taken), name: tag.name, img: tag.img ?? null, url: linkOf(tag.href) };
        taken.add(record.id);
        extra.set(record.id, record);
      }
      return [{ personId: record.id, isHost: tag.role === 'host' }];
    });
    return [
      ...listed.map((m) => ({ episode: episode.id, personId: m.personId, isHost: m.role === 'host' })),
      ...fromFeed.map((m) => ({ episode: episode.id, ...m }))
    ];
  });

  const sponsored = sponsorsOf(sponsors, ids);
  return {
    people: [
      ...people.map((p) => ({
        id: p.id,
        name: p.name,
        img: p.photo,
        bio: p.bio || undefined,
        url: linkOf(p.website, p.twitter, p.github)
      })),
      ...extra.values()
    ],
    appearances,
    sponsors: sponsors.map((s) => ({ id: s.id, name: s.name, url: s.url, img: s.logo })),
    sponsorships: episodes.flatMap((episode) =>
      (sponsored.get(episode.id) ?? []).map((sponsorId) => ({
        episode: episode.id,
        sponsorId,
        url: sponsorLinkOn(sponsors.find((s) => s.id === sponsorId)!, episode.id)
      }))
    )
  };
}
