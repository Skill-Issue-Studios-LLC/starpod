// The platform's data, as PLATFORM.md names it. Each type is the output of
// its valibot schema, so JSON read from the database or a request is parsed
// into exactly these shapes and nothing else.
import type { StarpodConfig } from 'starpod/config';
import * as v from 'valibot';

import { PersonSchema as CastPersonSchema, type Person, type Sponsor, SponsorSchema } from './cast';

export const HueSchema = v.pipe(
  v.number(),
  v.minValue(0),
  v.maxValue(360),
  v.brand('Hue')
);
export type Hue = v.InferOutput<typeof HueSchema>;
export const hue = (value: number): Hue => v.parse(HueSchema, value);

export const ThemeSchema = v.object({
  accent: HueSchema,
  mode: v.picklist(['light', 'dark', 'system'])
});
export type Theme = v.InferOutput<typeof ThemeSchema>;

// The shape of a draft. Starpod's own validation (non-empty blurb, at least
// one current host) runs when a site is built, since a draft may be mid-edit.
export const ShowSettingsSchema = v.object({
  blurb: v.string(),
  description: v.string(),
  /** Everyone on the show: its hosts, past and present, and its guests. */
  people: v.array(CastPersonSchema),
  sponsors: v.array(SponsorSchema),
  platforms: v.object({
    apple: v.optional(v.string()),
    appleIdNumber: v.optional(v.string()),
    overcast: v.optional(v.string()),
    pocketCasts: v.optional(v.string()),
    spotify: v.optional(v.string()),
    youtube: v.optional(v.string())
  }),
  rssFeed: v.string(),
  links: v.optional(
    v.array(
      v.object({
        label: v.string(),
        href: v.string(),
        icon: v.optional(
          v.picklist(['external', 'heart', 'link', 'sponsor', 'store'])
        )
      })
    )
  ),
  /** Starpod's own option. `slug` stays as it was made, so a renamed one keeps its links. */
  collections: v.optional(
    v.pipe(
      v.array(
        v.object({
          slug: v.pipe(v.string(), v.regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'A collection’s slug is lowercase words joined by hyphens.')),
          title: v.string(),
          intro: v.optional(v.string()),
          /** Feed ids, in the order they play. */
          episodes: v.pipe(
            v.array(v.pipe(v.string(), v.minLength(1))),
            v.check((ids) => new Set(ids).size === ids.length, 'An episode is listed twice.')
          ),
          /** Words that add every other episode with them in its title, as they come out. */
          match: v.optional(v.array(v.string())),
          /** Episodes its owner removed, which the words leave out. */
          exclude: v.optional(v.array(v.pipe(v.string(), v.minLength(1))))
        })
      ),
      v.check((all) => new Set(all.map(({ slug }) => slug)).size === all.length, 'Two collections have the same slug.')
    )
  ),
  theme: ThemeSchema,
  analytics: v.boolean()
});
export type ShowCollection = NonNullable<v.InferOutput<typeof ShowSettingsSchema>['collections']>[number];
export type ShowSettings = Omit<StarpodConfig, 'hosts' | 'collections'> & {
  collections?: ShowCollection[];
  people: Person[];
  sponsors: Sponsor[];
  theme: Theme;
  analytics: boolean;
};

export const PersonSchema = v.object({
  name: v.string(),
  role: v.string(),
  img: v.optional(v.string()),
  href: v.optional(v.string())
});
export type FeedPerson = v.InferOutput<typeof PersonSchema>;

export const FeedSnapshotSchema = v.object({
  url: v.string(),
  title: v.string(),
  description: v.string(),
  artwork: v.optional(v.string()),
  author: v.optional(v.string()),
  people: v.array(PersonSchema),
  /** Latest episode guid and episode count: changes when an episode lands. */
  fingerprint: v.string(),
  appleId: v.optional(v.string()),
  /**
   * Set while the hourly pass can't read the published feed at `url`: since
   * when, in ms, how many passes have counted against it, and how many mails
   * its owner was sent about it. See feed-down.ts.
   */
  down: v.optional(v.object({ url: v.string(), since: v.number(), passes: v.number(), mails: v.optional(v.number()) })),
  /** When the owner was last told that the feed is down, in ms. It stays once the feed is back. */
  downTold: v.optional(v.number())
});
export type FeedSnapshot = v.InferOutput<typeof FeedSnapshotSchema>;

/**
 * The last checkout opened for the show, for the owner who pressed Publish.
 * It stays with the plan through every change, so Publish goes back to it
 * while it can still be paid.
 */
const CheckoutSchema = v.object({
  id: v.string(),
  url: v.string(),
  ownerId: v.string(),
  /** When it can't be paid any more, in ms. */
  expiresAt: v.number(),
  /** The free trial it offers, in days; none for one that is paid from the start. */
  freeDays: v.optional(v.number())
});
export type Checkout = v.InferOutput<typeof CheckoutSchema>;
const checkout = v.optional(CheckoutSchema);

/**
 * `ended` lists subscriptions that ended before the current one (on a
 * trial, a former owner's that ended), so a late event for one of them
 * cannot bring it back. A canceled plan's own subscription has ended too,
 * without being listed.
 *
 * `seen` has, for each subscription that has not ended, when Polar had last
 * changed the copy the plan goes by, in ms. Of two deliveries in flight, the
 * one with the older copy may be saved last, and then changes nothing. A
 * plan from before this was saved has none, and takes the next copy whatever
 * its age.
 */
const subscription = {
  checkout,
  subscriptionId: v.string(),
  ended: v.optional(v.array(v.string())),
  seen: v.optional(v.record(v.string(), v.number()))
};
export const PlanSchema = v.variant('state', [
  v.object({ state: v.literal('trial'), checkout, ended: v.optional(v.array(v.string())) }),
  // `freeUntil`: when its free trial ends or ended, in ms. Nobody tells us of a trial's end, so it may have passed.
  v.object({ state: v.literal('active'), ...subscription, freeUntil: v.optional(v.number()) }),
  v.object({ state: v.literal('past_due'), ...subscription }),
  v.object({ state: v.literal('paused'), ...subscription }),
  v.object({ state: v.literal('canceled'), ...subscription })
]);
export type Plan = v.InferOutput<typeof PlanSchema>;

export const TargetSchema = v.picklist(['preview', 'production']);
export type Target = v.InferOutput<typeof TargetSchema>;

/**
 * What a production build publishes: its settings, the address it was built
 * for, and the feed fingerprint it was built from. They become the show's
 * published settings and fingerprint only once the build is ready, so a
 * build that fails changes neither.
 */
const PublishesSchema = v.object({
  /**
   * The settings' version: a Publish's own build number, and for a rebuild
   * the version of the published settings it rebuilds.
   */
  seq: v.number(),
  /**
   * The build's own number, in submission order. A build publishes unless
   * a newer settings version, or a later build of the same version, is
   * published already.
   */
  build: v.number(),
  settings: ShowSettingsSchema,
  siteUrl: v.string(),
  fingerprint: v.string(),
  /** Builds of these settings that failed in a row before this one; see rebuilds.ts. */
  failedBefore: v.optional(v.object({ count: v.number() }))
});

export const PublicationSchema = v.object({
  seq: v.number(),
  build: v.number(),
  siteUrl: v.string(),
  /**
   * What the owner was told of the builds that have failed since: that the
   * site isn't updating, or that it can't come back from being offline. The
   * next publication starts without it.
   */
  told: v.optional(v.picklist(['stale', 'offline']))
});
/** Which build the published settings came from, and the address it was built for. */
export type Publication = v.InferOutput<typeof PublicationSchema>;

export const DeploymentSchema = v.variant('state', [
  v.object({
    state: v.literal('building'),
    id: v.string(),
    target: TargetSchema,
    startedAt: v.string(),
    publishes: v.optional(PublishesSchema),
    offline: v.optional(v.literal(true))
  }),
  v.object({
    state: v.literal('ready'),
    id: v.string(),
    target: TargetSchema,
    url: v.string(),
    publishes: v.optional(PublishesSchema),
    offline: v.optional(v.literal(true))
  }),
  v.object({
    state: v.literal('error'),
    id: v.string(),
    target: TargetSchema,
    message: v.string(),
    offline: v.optional(v.literal(true)),
    /**
     * For a site's production build: what it was built from, and how many
     * builds of those settings have now failed in a row. The next build of
     * the same episodes and address carries the count on.
     */
    failed: v.optional(
      v.object({
        seq: v.number(),
        siteUrl: v.string(),
        fingerprint: v.string(),
        startedAt: v.string(),
        count: v.number()
      })
    )
  })
]);
/**
 * A production deployment either builds the site (`publishes`, or none for
 * an old row) or, with `offline`, sends the page saying the site is
 * offline once the plan has ended.
 */
export type Deployment = v.InferOutput<typeof DeploymentSchema>;

export const DnsRecordSchema = v.object({
  type: v.picklist(['A', 'CNAME', 'TXT']),
  name: v.string(),
  value: v.string()
});
export type DnsRecord = v.InferOutput<typeof DnsRecordSchema>;

export const DomainSchema = v.variant('state', [
  v.object({
    state: v.literal('awaiting_dns'),
    records: v.array(DnsRecordSchema),
    /**
     * Set until the host has the domain. It gets it once the owner's TXT
     * record is found (domain-proof.ts), so until then this only reserves
     * the name. A row without it was attached already, and needs no proof.
     */
    attaching: v.optional(v.literal(true)),
    /**
     * Was live, and is being checked again after its binding was put back:
     * still the site's address, and a lapsed site may verify it, as it is
     * one the site keeps, not a new one.
     */
    kept: v.optional(v.literal(true))
  }),
  v.object({ state: v.literal('live') })
]);
export type Domain = v.InferOutput<typeof DomainSchema>;

export type Show = {
  id: string;
  ownerId: string;
  /** `<slug>.<SITES_DOMAIN>` */
  slug: string;
  feed: FeedSnapshot;
  draft: ShowSettings;
  published: ShowSettings | null;
  publication: Publication | null;
  projectId: string | null;
  plan: Plan;
  /**
   * The secret in the show's claim link, while one is out: whoever opens the
   * link and signs in becomes the owner. Only a trial show has one.
   */
  claimToken: string | null;
};
