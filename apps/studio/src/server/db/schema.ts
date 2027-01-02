import { sql } from 'drizzle-orm';
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core';

// Better Auth's tables, with the columns its drizzle adapter expects.
const timestamps = {
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date())
    .$onUpdateFn(() => new Date())
};

export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' })
    .notNull()
    .default(false),
  image: text('image'),
  ...timestamps
});

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  token: text('token').notNull().unique(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  ...timestamps
});

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', {
    mode: 'timestamp_ms'
  }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', {
    mode: 'timestamp_ms'
  }),
  scope: text('scope'),
  password: text('password'),
  ...timestamps
});

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  ...timestamps
});

// Better Auth's rate-limit counts, so every server instance shares one limit
// (in memory, each Vercel instance would count on its own).
export const rateLimit = sqliteTable('rate_limit', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  count: integer('count').notNull(),
  lastRequest: integer('last_request').notNull()
});

// The platform's tables. Each union (Plan, Deployment, Domain) is stored as
// its discriminant in a column plus the rest as JSON; src/server/db/store.ts
// joins them back and parses them, so nothing else reads these columns.

export const show = sqliteTable(
  'show',
  {
    id: text('id').primaryKey(),
    ownerId: text('owner_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Whose trial allowance it uses, whoever owns it since; see limits.ts. */
  createdBy: text('created_by'),
  slug: text('slug').notNull().unique(),
    feed: text('feed', { mode: 'json' }).notNull(),
    draft: text('draft', { mode: 'json' }).notNull(),
    published: text('published', { mode: 'json' }),
    /** Which build `published` came from, and the address it was built for. */
    publication: text('publication', { mode: 'json' }),
    /** Counts production builds: each takes the next number, in order. */
    buildSeq: integer('build_seq').notNull().default(0),
    /**
     * Held while a production build is submitted and recorded, so a rebuild's
     * check and a Publish's submission can't interleave. Lapses after two
     * minutes, for a holder that never let go.
     */
    submitLock: text('submit_lock'),
    submitLockAt: integer('submit_lock_at'),
    /** Held while one request changes the show's domain, at Vercel and here. */
    domainLock: text('domain_lock'),
    domainLockAt: integer('domain_lock_at'),
    projectId: text('project_id'),
    planState: text('plan_state').notNull(),
    plan: text('plan', { mode: 'json' }).notNull(),
    /**
     * The secret in the show's claim link, while one is out: whoever opens it
     * and signs in takes the show over. Only a trial show has one.
     */
    claimToken: text('claim_token'),
    /**
     * Where the owner has contact form messages sent instead of their email.
     * A secret of theirs, so it is no part of the settings, which builds hold,
     * and a claim clears it.
     */
    contactWebhook: text('contact_webhook'),
    /** When its owner deleted it: nothing shows it from then on, and delete-show.ts removes what is left. */
    deletingAt: integer('deleting_at', { mode: 'timestamp_ms' }),
    /**
     * The Idempotency-Key of a site made without an account, scoped to the client it came
     * from: a retry of a creation whose answer was lost finds the site it
     * already made instead of making a second one. See agents.ts.
     */
    creationKey: text('creation_key'),
    /** Who asked for it, as a keyed hash of their address: what the creation counts against. */
    creationClient: text('creation_client'),
    ...timestamps
  },
  (table) => [
    uniqueIndex('show_claim_token_unique').on(table.claimToken),
    uniqueIndex('show_creation_key_unique').on(table.creationKey),
    index('show_owner_id_created_at_idx').on(table.ownerId, table.createdAt),
    index('show_created_by_idx').on(table.createdBy),
    index('show_creation_client_created_at_idx').on(table.creationClient, table.createdAt)
  ]
);

export const deployment = sqliteTable(
  'deployment',
  {
    id: text('id').primaryKey(),
    showId: text('show_id')
      .notNull()
      .references(() => show.id, { onDelete: 'cascade' }),
    state: text('state').notNull(),
    payload: text('payload', { mode: 'json' }).notNull(),
    /** The account whose preview limits it uses; null for one no limit counts. */
    countedFor: text('counted_for'),
    ...timestamps
  },
  (table) => [
    index('deployment_show_id_created_at_idx').on(table.showId, table.createdAt),
    index('deployment_counted_for_created_at_idx').on(table.countedFor, table.createdAt),
    // Only the few rows still building, for the hourly pass.
    index('deployment_building_idx').on(table.createdAt).where(sql`state = 'building'`)
  ]
);

export const domain = sqliteTable(
  'domain',
  {
    name: text('name').primaryKey(),
    showId: text('show_id')
      .notNull()
      .references(() => show.id, { onDelete: 'cascade' }),
    state: text('state').notNull(),
    payload: text('payload', { mode: 'json' }).notNull(),
    ...timestamps
  },
  // One domain per show, however many tabs connect at once.
  (table) => [uniqueIndex('domain_show_id_unique').on(table.showId)]
);
