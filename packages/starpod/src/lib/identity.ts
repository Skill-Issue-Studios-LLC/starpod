/**
 * Who is who. The cast gives people ids; the feed and the config give only
 * names. This decides which person each name is, and nothing else does:
 *
 * - Everyone in the cast is a person, and so is each configured host.
 * - A name is one of them when it is theirs (`sameName`), or a spelling
 *   surely close to theirs and to no one else's (`closest`). A close spelling
 *   is someone else all the same when both have links and none agree, except
 *   between two hosts: a feed often links its hosts to the network's site.
 *   Only a feed host can be a configured host the cast doesn't have.
 * - Any other name is a person by itself, whose id is its slug.
 *
 * Pages say this in public, where joining two people is worse than splitting
 * one, so whatever is in doubt is split.
 */
import type { Cast } from '../cast';
import type { Host } from '../utils/config';
import { closest, nameSlug, sameName } from './cast';
import type { FeedPerson } from './feed';
import { addressesOf } from './person-link';

interface Named {
  name: string;
  links: Set<string>;
  /** Whether the cast, the config or the feed has them host an episode. */
  isHost: boolean;
}

interface Person extends Named {
  id: string;
  record?: Cast['people'][number];
  /** The configured host they are. */
  host?: Host;
}

const apart = (a: Named, b: Named) =>
  !(a.isHost && b.isHost) &&
  a.links.size > 0 &&
  b.links.size > 0 &&
  a.links.isDisjointFrom(b.links);

/**
 * Who each name in `hosts` and `credits` is. `credits` are the feed's people,
 * oldest first, so a spelling a later episode brings can't take the place of
 * one that is already someone's.
 */
export function whoIsWho(
  cast: Cast,
  hosts: Array<Host>,
  credits: Array<FeedPerson>
): { byName: (name: string) => Person; hostById: Map<string, Host> } {
  const names = new Map<string, Named>();
  const note = (name: string, hrefs: Array<string | undefined>, isHost: boolean) => {
    const slug = nameSlug(name);
    const known = names.get(slug);
    names.set(slug, {
      name: known?.name ?? name,
      links: addressesOf(hrefs).union(known?.links ?? new Set()),
      isHost: isHost || Boolean(known?.isHost)
    });
  };
  // Undefined for a name two configured hosts share, which is neither's.
  const hostNamed = new Map<string, Host | undefined>();
  for (const host of hosts) {
    const slug = nameSlug(host.name);
    hostNamed.set(slug, hostNamed.has(slug) ? undefined : host);
    note(host.name, [host.website, host.twitter, host.github], true);
  }
  for (const { href, name, role } of credits) {
    note(name, [href], role === 'host');
  }

  const people: Array<Person> = cast.people.map((record) => ({
    id: record.id,
    name: record.name,
    links: addressesOf([record.url]),
    isHost: cast.appearances.some(({ isHost, personId }) => isHost && personId === record.id),
    record
  }));
  const castIds = new Set(people.map(({ id }) => id));
  const inCast = ({ name }: Named) => cast.people.some((person) => sameName(person.name, name));

  const bySlug = new Map<string, Person>();
  // The cast's own names first, so a close spelling is weighed against all
  // that is known of whoever it could be.
  const { theirs = [], others = [] } = Object.groupBy([...names], ([, named]) =>
    inCast(named) ? 'theirs' : 'others'
  );
  for (const [slug, named] of [...theirs, ...others]) {
    const host = hostNamed.get(slug);
    const [match, rival] = closest(
      named.name,
      people.filter((person) =>
        // Two configured hosts are two people, however close their names.
        hostNamed.has(slug)
          ? person.record && (!person.host || person.host === host)
          : person.record || named.isHost
      )
    );
    const same = match !== undefined && sameName(named.name, match.name);
    if (match && !rival && (same || !apart(named, match))) {
      if (!same) {
        console.warn(
          `[starpod] “${named.name}” is taken to be “${match.name}”, so they share one page. If they are two people, add “${named.name}” to the cast; if they are one, use one spelling.`
        );
      }
      match.links = match.links.union(named.links);
      match.isHost ||= named.isHost;
      match.host ??= host;
      bySlug.set(slug, match);
      continue;
    }
    // No slug has a "~", so no other name comes to an id made with one.
    let id = slug;
    while (castIds.has(id)) {
      id += '~';
    }
    const person = { ...named, id, host };
    bySlug.set(slug, person);
    if (host) {
      people.push(person);
    }
  }

  return {
    byName: (name) => bySlug.get(nameSlug(name))!,
    hostById: new Map(people.flatMap(({ host, id }) => (host ? [[id, host]] : [])))
  };
}
