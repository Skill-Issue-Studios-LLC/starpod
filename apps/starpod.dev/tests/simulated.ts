import type { Hosting, SiteFile } from '../src/server/platform/types';
import { polarBilling, type Subscriptions } from '../src/server/platform/polar-billing';
import { delivery, secret } from './polar-webhook';

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;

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
    ensureProject: async (slug) => `prj_${slug}`,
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

type Status = 'active' | 'past_due' | 'paused' | 'canceled';
const EVENT = { active: 'active', past_due: 'past_due', paused: 'paused', canceled: 'revoked' } as const;
export type PolarEvent = { type: string; data: { id: string } };

/** Polar answers lookups from a replica, which may not have the last change yet. */
export function simulatedPolar({ dice, weather }: World, metadata: { showId: string; ownerId: string }) {
  const at = () => new Date(Date.now()).toISOString();
  type Subscription = Awaited<ReturnType<Subscriptions['get']>> & { status: Status };
  let now: Subscription[] = [];
  let before = now;
  const answer = () => {
    if (weather() === 'rough' && dice.chance(0.05)) throw new Lost('Polar could not be reached');
    return weather() === 'rough' && dice.chance(0.3) ? before : now;
  };
  const { parseWebhook } = polarBilling({
    accessToken: 'unused',
    webhookSecret: secret,
    environment: 'sandbox',
    subscriptions: {
      get: async (id) => (answer().find((s) => s.id === id) ?? now.find((s) => s.id === id))!,
      list: async ({ status }) => ({ items: answer().filter((s) => (status as string[]).includes(s.status)) })
    }
  });

  return {
    parseWebhook,
    request: (event: PolarEvent) => delivery(event),
    notEnded: () => now.filter((s) => s.status !== 'canceled'),
    everSold: () => now.length > 0,
    buy(): PolarEvent {
      before = now;
      const id = `sub_${now.length + 1}`;
      now = [...now, { id, status: 'active', started_at: at(), created_at: at(), modified_at: at(), metadata }];
      return { type: 'subscription.active', data: now.at(-1)! };
    },
    change(id: string, status: Status): PolarEvent {
      before = now;
      now = now.map((s) => (s.id === id ? { ...s, status, modified_at: at() } : s));
      return { type: `subscription.${EVENT[status]}`, data: now.find((s) => s.id === id)! };
    }
  };
}
