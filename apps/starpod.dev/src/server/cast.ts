// Who is on each episode, stored as little as possible. A person who hosts a
// run of episodes stores the run (`hosting`), and an episode is saved only
// where it departs from what the run says (`exceptions`): an absent host, a
// guest host, a guest. Everything else is inferred here, from the feed's
// episode order. Episodes are keyed by their feed id (the <guid>, else the
// audio URL, as Starpod keys them), which survives a retitled episode.
import * as v from 'valibot';

/** An episode's id in the feed: its <guid>, else its audio URL. */
export type EpisodeId = string;

export const RoleSchema = v.picklist(['host', 'guest']);
export type Role = v.InferOutput<typeof RoleSchema>;

const EpisodeIdSchema = v.pipe(v.string(), v.minLength(1));

export const PersonSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  name: v.string(),
  bio: v.string(),
  photo: v.nullable(v.string()),
  github: v.optional(v.string()),
  twitter: v.optional(v.string()),
  website: v.optional(v.string()),
  /** Hosts every episode from `from` to `until`, inclusive; a missing end is open. */
  hosting: v.optional(
    v.object({ from: v.optional(EpisodeIdSchema), until: v.optional(EpisodeIdSchema) })
  ),
  /** Only where an episode departs from `hosting`. */
  exceptions: v.record(EpisodeIdSchema, v.picklist(['host', 'guest', 'absent']))
});
export type Person = v.InferOutput<typeof PersonSchema>;

export const SponsorSchema = v.object({
  id: v.pipe(v.string(), v.minLength(1)),
  name: v.string(),
  url: v.string(),
  logo: v.nullable(v.string()),
  episodes: v.pipe(
    v.array(EpisodeIdSchema),
    v.check((ids) => new Set(ids).size === ids.length, 'An episode is listed twice.')
  ),
  /** The episodes with a link of their own, in place of `url`. */
  links: v.optional(v.record(EpisodeIdSchema, v.string()))
});
export type Sponsor = v.InferOutput<typeof SponsorSchema>;

/** An id for a person, sponsor or collection: its name as a slug, or `nameless`, unique among `taken`. */
export function personId(name: string, taken: ReadonlySet<string> = new Set(), nameless = 'person'): string {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || nameless;
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
  return id;
}

export type CastMember = { personId: string; role: Role };

/**
 * The show's hosts now: everyone whose run is still open. They are the site's
 * hosts (its About page) and, through Starpod, the cast of any episode
 * nothing else names.
 */
export const currentHosts = (people: readonly Person[]) =>
  people.filter((person) => person.hosting && person.hosting.until === undefined);

/** Each episode's position, oldest first. */
type Order = ReadonlyMap<EpisodeId, number>;
const orderOf = (episodes: readonly EpisodeId[]): Order => new Map(episodes.map((id, i) => [id, i]));

/**
 * Whether the person's run covers the episode. A run whose end the feed no
 * longer has covers nothing: guessing an open end would credit a former host
 * with every episode since.
 */
function inRun(person: Person, id: EpisodeId, order: Order): boolean {
  if (!person.hosting) return false;
  const at = order.get(id);
  if (at === undefined) return false;
  const { from, until } = person.hosting;
  const start = from === undefined ? 0 : order.get(from);
  const end = until === undefined ? Number.POSITIVE_INFINITY : order.get(until);
  if (start === undefined || end === undefined) return false;
  return at >= start && at <= end;
}

const inferred = (person: Person, id: EpisodeId, order: Order): Role | null =>
  inRun(person, id, order) ? 'host' : null;

function roleIn(person: Person, id: EpisodeId, order: Order): Role | null {
  const exception = Object.hasOwn(person.exceptions, id) ? person.exceptions[id] : undefined;
  if (exception === 'absent') return null;
  return exception ?? inferred(person, id, order);
}

/** The person's role on one episode, or null when they are not on it. */
export const roleOn = (person: Person, id: EpisodeId, episodes: readonly EpisodeId[]) =>
  roleIn(person, id, orderOf(episodes));

/** Every episode's cast, oldest first, in the people's order. */
export function castOf(
  people: readonly Person[],
  episodes: readonly EpisodeId[]
): Map<EpisodeId, CastMember[]> {
  const order = orderOf(episodes);
  return new Map(
    episodes.map((id) => [
      id,
      people.flatMap((person) => {
        const role = roleIn(person, id, order);
        return role ? [{ personId: person.id, role }] : [];
      })
    ])
  );
}

/**
 * Sets the person's role on the given episodes (null: not on them). Only a
 * departure from their run is stored; setting it back to what the run says
 * forgets it. An absence is always kept: the episodes' feed tags would
 * otherwise bring the person back. One pass however many episodes change,
 * for "Add all" on a long feed.
 */
export function withRole(
  person: Person,
  episodes: readonly EpisodeId[],
  ids: readonly EpisodeId[],
  role: Role | null
): Person {
  const order = orderOf(episodes);
  const exceptions = { ...person.exceptions };
  for (const id of ids) {
    if (role !== null && role === inferred(person, id, order)) delete exceptions[id];
    else exceptions[id] = role ?? 'absent';
  }
  return { ...person, exceptions };
}

/**
 * Sets the person's run (undefined: not a host). Host exceptions the new run
 * makes true anyway are dropped; the rest, decided episode by episode, stay,
 * absences included, since feed tags could otherwise bring the person back.
 */
export function withHosting(
  person: Person,
  episodes: readonly EpisodeId[],
  hosting: Person['hosting']
): Person {
  const next: Person = { ...person, hosting };
  const order = orderOf(episodes);
  const exceptions = Object.fromEntries(
    Object.entries(person.exceptions).filter(([id, exception]) => {
      const run = inferred(next, id, order);
      return !(exception === 'host' && run === 'host');
    })
  );
  return { ...next, exceptions };
}

/** Each episode's sponsors, oldest first, in the sponsors' order. */
export function sponsorsOf(
  sponsors: readonly Sponsor[],
  episodes: readonly EpisodeId[]
): Map<EpisodeId, string[]> {
  return new Map(
    episodes.map((id) => [id, sponsors.filter((s) => s.episodes.includes(id)).map((s) => s.id)])
  );
}

/** Adds or removes one episode from a sponsor. Removing it forgets its own link. */
export function withSponsored(sponsor: Sponsor, id: EpisodeId, on: boolean): Sponsor {
  const others = sponsor.episodes.filter((episode) => episode !== id);
  return on ? { ...sponsor, episodes: [...others, id] } : { ...withSponsorLink(sponsor, id, ''), episodes: others };
}

/** The episode's own link for the sponsor, if it has one. */
export const sponsorLinkOn = ({ links }: Sponsor, id: EpisodeId): string | undefined =>
  links && Object.hasOwn(links, id) ? links[id] : undefined;

/** Gives the episode a link of its own; an empty one goes back to the sponsor's. */
export function withSponsorLink(sponsor: Sponsor, id: EpisodeId, url: string): Sponsor {
  const { [id]: _, ...links } = sponsor.links ?? {};
  if (url) links[id] = url;
  return { ...sponsor, links: Object.keys(links).length ? links : undefined };
}
