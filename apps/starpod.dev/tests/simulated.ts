import type { Hosting, SiteFile } from '../src/server/platform/types';
import { errors } from '@polar-sh/sdk/2027-01';
import { polarBilling, type Subscriptions } from '../src/server/platform/polar-billing';
import { delivery, secret } from './polar-webhook';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
const QUARTER = 15 * MINUTE;

export function dice(seed: number) {
  const roll = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
    return ((n ^ (n >>> 14)) >>> 0) / 2 ** 32;
  };
  return {
    chance: (of: number) => roll() < of,
    pick: <T>(from: readonly T[]): T => from[Math.floor(roll() * from.length)],
    upTo: (most: number) => Math.floor(roll() * most)
  };
}
export type Dice = ReturnType<typeof dice>;

export class Lost extends Error {}

/** `rough`: anything can fail. `calm`: nothing does. `failing`: every build fails, and nothing else. */
export type Weather = 'rough' | 'calm' | 'failing';

type World = {
  dice: Dice;
  weather: () => Weather;
  pass: (ms: number) => void;
};

type Build = {
  id: string;
  ref?: string;
  offline: boolean;
  episodes: number;
  state: 'building' | 'ready' | 'error';
  works: boolean;
  settlesAt: number;
};

const feedOf = (files: SiteFile[]): string => {
  const site = files.find(({ file }) => file === 'starpod.json');
  return JSON.parse(String(site?.data)).config.rssFeed;
};

/** `episodesIn`: how many episodes the feed at an address has. It throws if no feed is there. */
export function simulatedVercel({ dice, weather, pass }: World, episodesIn: (feedUrl: string) => number, cutOff: () => void) {
  const builds: Build[] = [];
  let served: Build | undefined;
  let worked = 0;

  const settle = () => {
    const due = builds.filter((b) => b.state === 'building' && b.settlesAt <= Date.now());
    for (const build of due.sort((a, b) => a.settlesAt - b.settlesAt)) {
      build.state = build.works ? 'ready' : 'error';
      if (!build.works) continue;
      served = build;
      worked += 1;
    }
  };

  const send = async (offline: boolean, episodes: number, ref?: string) => {
    pass(1000);
    const rough = weather() === 'rough';
    const answer = rough ? dice.pick(['comes', 'comes', 'comes', 'comes', 'comes', 'comes', 'lost', 'never', 'unsent']) : 'comes';
    if (answer === 'unsent') throw new Lost('The host could not be reached');
    const build: Build = {
      id: `dpl_${builds.length + 1}`,
      ref,
      offline,
      episodes,
      state: 'building',
      works: rough ? dice.chance(0.3) : weather() === 'calm',
      settlesAt: Date.now() + (rough ? dice.pick([MINUTE / 2, MINUTE, 5 * MINUTE]) : MINUTE)
    };
    builds.push(build);
    if (answer === 'lost') throw new Lost('The host’s answer was lost');
    if (answer === 'never') {
      cutOff();
      return new Promise<never>(() => {});
    }
    return { id: build.id, url: `https://${build.id}.example` };
  };

  const hosting = {
    ensureProject: async ({ slug }) => `prj_${slug}`,
    async deleteProject(_show, fence) {
      await fence();
      builds.length = 0;
      served = undefined;
    },
    countVisits: async () => {},
    visits: async () => null,
    deploy: async (_project, files, _target, ref) => send(false, episodesIn(feedOf(files)), ref),
    takeOffline: (_project, ref) => send(true, 0, ref),
    findDeployment: async (_project, ref) => builds.find((b) => b.ref === ref) ?? null,
    async deploymentStatus(id) {
      settle();
      const state = builds.find((b) => b.id === id)?.state;
      if (state === 'ready') return { state, url: `https://${id}.example` };
      return state === 'building' ? { state } : { state: 'error', message: 'exit code 1' };
    },
    async productionDeployment() {
      settle();
      const target = builds.at(-1);
      if (!target) return null;
      if (target.state === 'ready') return { id: served!.id, state: 'ready' };
      return { id: target.id, state: target.state === 'error' ? 'failed' : 'building' };
    },
    listDomains: async () => []
  } satisfies Partial<Hosting>;

  return {
    hosting,
    builds,
    served: () => (settle(), served),
    worked: () => (settle(), worked)
  };
}

type Status = 'trialing' | 'active' | 'past_due' | 'paused' | 'canceled';
/** What tells of a status a subscription changes to. Nothing we listen to tells of a trial turned paid. */
const EVENT = { active: 'active', past_due: 'past_due', paused: 'paused', canceled: 'revoked' } as const;
/** The plan's state while its subscription has this status: on a free trial it is active. */
export const planStateOf = (status: Status) => (status === 'trialing' ? 'active' : status);
export type PolarEvent = { type: string; data: { id: string } };

/** What createPolar answers with: the Polar of the show being run. */
export const sdk: { polar?: object } = {};

/** Polar answers lookups from a replica, which may not have the last change yet, if that was within the hour. */
export function simulatedPolar({ dice, weather, pass }: World, metadata: { showId: string; ownerId: string }) {
  const at = () => new Date(Date.now()).toISOString();
  type Subscription = Awaited<ReturnType<Subscriptions['get']>> & { status: Status; cancel_at_period_end: boolean };
  type Session = { id: string; url: string; status: string; expires_at: string; subscription_id: null; metadata: Record<string, unknown> };
  let now: Subscription[] = [];
  let before = now;
  let sessions: Session[] = [];
  let sessionsBefore = sessions;
  let changedAt = 0;
  let sessionsChangedAt = 0;
  const events: PolarEvent[] = [];
  const mayFail = () => {
    if (weather() === 'rough' && dice.chance(0.05)) throw new Lost('Polar could not be reached');
  };
  const lags = (since: number) => weather() === 'rough' && dice.chance(0.3) && Date.now() - since < HOUR;
  const answer = () => {
    mayFail();
    return lags(changedAt) ? before : now;
  };
  const missing = (id: string) => new errors.ResourceNotFound(404, { error: 'ResourceNotFound', detail: id } as never);
  const change = (id: string, to: Partial<Subscription>) => {
    before = now;
    changedAt = Date.now();
    now = now.map((s) => (s.id === id ? { ...s, ...to, modified_at: at() } : s));
    return now.find((s) => s.id === id)!;
  };
  /** Polar marks the ones whose time is up every quarter of an hour. One being paid stays as it is. */
  const expire = () => {
    const lastRun = Math.floor(Date.now() / QUARTER) * QUARTER;
    sessions = sessions.map((c) => (c.status === 'open' && Date.parse(c.expires_at) <= lastRun ? { ...c, status: 'expired' } : c));
  };
  const payable = () => (expire(), sessions.filter((c) => c.status === 'open' && Date.parse(c.expires_at) > Date.now()));
  const setSession = (session: Session, status: string) => {
    sessionsBefore = sessions;
    sessionsChangedAt = Date.now();
    sessions = sessions.map((c) => (c.id === session.id ? { ...c, status } : c));
  };
  sdk.polar = {
    subscriptions: {
      get: async (id: string) => {
        const found = answer().find((s) => s.id === id);
        if (!found) throw missing(id);
        return found;
      },
      list: async ({ status }: { status?: string[] }) => ({ items: answer().filter((s) => status?.includes(s.status) ?? true) }),
      async *iterList({ status }: { status?: string[] }) {
        yield* answer().filter((s) => status?.includes(s.status) ?? true);
      },
      revoke: async (id: string) => {
        pass(300);
        mayFail();
        const it = now.find((s) => s.id === id)!;
        if (it.status === 'canceled') throw new Lost('AlreadyCanceledSubscription');
        events.push({ type: 'subscription.revoked', data: change(id, { status: 'canceled' }) });
        if (weather() === 'rough' && dice.chance(0.1)) throw new Lost('Polar’s answer was lost');
      }
    },
    checkouts: {
      create: async ({ metadata }: { metadata: Record<string, unknown> }) => {
        pass(300);
        mayFail();
        const id = `cs_${sessions.length + 1}`;
        const made = { id, url: `https://polar.example/${id}`, status: 'open', expires_at: new Date(Date.now() + 24 * HOUR).toISOString(), subscription_id: null, metadata };
        sessionsBefore = sessions;
        sessionsChangedAt = Date.now();
        sessions = [...sessions, made];
        return made;
      },
      update: async (id: string) => {
        pass(300);
        mayFail();
        if (!payable().some((c) => c.id === id)) throw new Lost('The checkout is not open');
      },
      get: async (id: string) => {
        mayFail();
        expire();
        const found = (lags(sessionsChangedAt) ? sessionsBefore : sessions).find((c) => c.id === id);
        if (!found) throw missing(id);
        return found;
      }
    }
  };
  const billing = polarBilling({ accessToken: 'unused', webhookSecret: secret, environment: 'sandbox' });
  // The checkout's own subscription_id stays null: it only names one that the checkout upgrades.
  // Every other one starts with a free trial, whose start has an event of its own.
  const sell = (data: Record<string, unknown>, checkout_id: string): PolarEvent => {
    before = now;
    changedAt = Date.now();
    const id = `sub_${now.length + 1}`;
    const trial = now.length % 2 === 0;
    const trial_end = trial ? new Date(Date.now() + 14 * 24 * HOUR).toISOString() : null;
    now = [...now, { id, status: trial ? 'trialing' : 'active', started_at: at(), created_at: at(), modified_at: null, trial_end, cancel_at_period_end: false, checkout_id, metadata: data }];
    return { type: trial ? 'subscription.created' : 'subscription.active', data: now.at(-1)! };
  };

  return {
    billing,
    request: (event: PolarEvent) => delivery(event),
    notEnded: () => now.filter((s) => s.status !== 'canceled'),
    goingOn: () => now.filter((s) => s.status !== 'canceled' && !s.cancel_at_period_end),
    everSold: () => now.length > 0,
    ownEvents: () => events.splice(0),
    /** Pays the checkout at this address, once. */
    buy(url: string): PolarEvent | undefined {
      const session = payable().find((c) => c.url === url);
      if (!session) return undefined;
      setSession(session, 'succeeded');
      return sell(session.metadata, session.id);
    },
    /** Starts to pay the checkout at this address; the bank answers later. */
    startToBuy(url: string): boolean {
      const session = payable().find((c) => c.url === url);
      if (session) setSession(session, 'confirmed');
      return Boolean(session);
    },
    beingPaid: () => sessions.some((c) => c.status === 'confirmed'),
    /** The bank's answer. One that is refused can be paid again. */
    finishBuying(paid: boolean): PolarEvent | undefined {
      const session = sessions.find((c) => c.status === 'confirmed');
      if (!session) return undefined;
      setSession(session, paid ? 'succeeded' : 'open');
      return paid ? sell(session.metadata, session.id) : undefined;
    },
    /** One that slipped through: another payment, as if a second checkout had been open. */
    sellAnother: (): PolarEvent => sell({ ...metadata, onlyOne: 'yes' }, `cs_other_${now.length + 1}`),
    cancelAtPeriodEnd: (id: string) => void change(id, { cancel_at_period_end: true }),
    change(id: string, status: keyof typeof EVENT): PolarEvent | undefined {
      const turnsPaid = status === 'active' && now.find((s) => s.id === id)?.status === 'trialing';
      const data = change(id, { status });
      return turnsPaid ? undefined : { type: `subscription.${EVENT[status]}`, data };
    }
  };
}
