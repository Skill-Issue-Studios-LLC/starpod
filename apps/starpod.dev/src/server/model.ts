// The platform's data, as PLATFORM.md names it. Each type is the output of
// its valibot schema, so JSON read from the database or a request is parsed
// into exactly these shapes and nothing else.
import type { StarpodConfig } from 'starpod/config';
import * as v from 'valibot';

export const HueSchema = v.pipe(
  v.number(),
  v.minValue(0),
  v.maxValue(360),
  v.brand('Hue')
);
export type Hue = v.InferOutput<typeof HueSchema>;
export const hue = (value: number): Hue => v.parse(HueSchema, value);

/** US dollars, as the registrar quotes them. Stripe takes cents. */
export const UsdSchema = v.pipe(v.number(), v.minValue(0), v.brand('Usd'));
export type Usd = v.InferOutput<typeof UsdSchema>;
export const usd = (value: number): Usd => v.parse(UsdSchema, value);

export const ThemeSchema = v.object({
  accent: HueSchema,
  mode: v.picklist(['light', 'dark', 'system'])
});
export type Theme = v.InferOutput<typeof ThemeSchema>;

const HostSchema = v.object({
  name: v.string(),
  bio: v.string(),
  img: v.string(),
  github: v.optional(v.string()),
  twitter: v.optional(v.string()),
  website: v.optional(v.string())
});

// The shape of a draft. Starpod's own validation (non-empty blurb, at least
// one host) runs when a site is built, since a draft may be mid-edit.
export const ShowSettingsSchema = v.object({
  blurb: v.string(),
  description: v.string(),
  hosts: v.array(HostSchema),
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
  theme: ThemeSchema,
  analytics: v.boolean(),
  indexable: v.boolean()
});
export type ShowSettings = StarpodConfig & {
  theme: Theme;
  analytics: boolean;
  indexable: boolean;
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
  appleId: v.optional(v.string())
});
export type FeedSnapshot = v.InferOutput<typeof FeedSnapshotSchema>;

export const PlanSchema = v.variant('state', [
  v.object({ state: v.literal('trial') }),
  v.object({ state: v.literal('active'), stripeSubscriptionId: v.string() }),
  v.object({ state: v.literal('past_due'), stripeSubscriptionId: v.string() }),
  v.object({ state: v.literal('canceled') })
]);
export type Plan = v.InferOutput<typeof PlanSchema>;

export const TargetSchema = v.picklist(['preview', 'production']);
export type Target = v.InferOutput<typeof TargetSchema>;

export const DeploymentSchema = v.variant('state', [
  v.object({
    state: v.literal('building'),
    id: v.string(),
    target: TargetSchema,
    startedAt: v.string()
  }),
  v.object({
    state: v.literal('ready'),
    id: v.string(),
    target: TargetSchema,
    url: v.string()
  }),
  v.object({
    state: v.literal('error'),
    id: v.string(),
    target: TargetSchema,
    message: v.string()
  })
]);
export type Deployment = v.InferOutput<typeof DeploymentSchema>;

export const DnsRecordSchema = v.object({
  type: v.picklist(['A', 'CNAME', 'TXT']),
  name: v.string(),
  value: v.string()
});
export type DnsRecord = v.InferOutput<typeof DnsRecordSchema>;

export const DomainSchema = v.union([
  v.object({
    source: v.literal('own'),
    state: v.literal('awaiting_dns'),
    records: v.array(DnsRecordSchema)
  }),
  v.object({ source: v.literal('own'), state: v.literal('live') }),
  v.object({
    source: v.literal('purchase'),
    state: v.literal('checkout'),
    quote: UsdSchema,
    stripeSessionId: v.string()
  }),
  v.object({
    source: v.literal('purchase'),
    state: v.literal('registering'),
    orderId: v.string(),
    // Kept so a registration that fails after payment can be refunded.
    paymentId: v.string()
  }),
  v.object({
    source: v.literal('purchase'),
    state: v.literal('live'),
    renewsAt: v.string()
  }),
  v.object({
    source: v.literal('purchase'),
    state: v.literal('failed'),
    reason: v.string()
  })
]);
export type Domain = v.InferOutput<typeof DomainSchema>;

const text = (max: number) => v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(max));

/** The registrant: the customer, as the registrar needs them. */
export const ContactSchema = v.object({
  firstName: text(80),
  lastName: text(80),
  email: v.pipe(v.string(), v.trim(), v.email(), v.maxLength(254)),
  /** E.164, e.g. +14155550123 */
  phone: v.pipe(v.string(), v.regex(/^\+[1-9]\d{6,14}$/)),
  address1: text(200),
  city: text(100),
  /** Empty where a country has no states or provinces. */
  state: v.pipe(v.string(), v.trim(), v.maxLength(100)),
  zip: v.pipe(v.string(), v.trim(), v.maxLength(20)),
  /** ISO 3166-1 alpha-2 */
  country: v.pipe(v.string(), v.regex(/^[A-Z]{2}$/))
});

export type Show = {
  id: string;
  ownerId: string;
  /** `<slug>.<SITES_DOMAIN>` */
  slug: string;
  feed: FeedSnapshot;
  draft: ShowSettings;
  published: ShowSettings | null;
  projectId: string | null;
  plan: Plan;
};
