// Two shows and one domain name, with connects, checks, removes, claims, plan
// changes and hourly passes that overlap in any order (overlap.ts).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';
import type { Hosting } from '../src/server/platform/types';
import { allInTurn, OVERLAP_RUNS, together, turns } from './overlap';
import { fc, TIMEOUT } from './properties';

vi.mock('@vercel/functions', () => ({ waitUntil: () => {} }));
vi.mock('../src/server/db/store', async (original) => allInTurn(await original<object>(), false));

let store: typeof import('../src/server/db/store');
let domains: typeof import('../src/server/domains');
let publish: typeof import('../src/server/publish');
let platform: typeof import('../src/server/platform').platform;
let proofRecord: typeof import('../src/server/domain-proof').proofRecord;

const HOUR = 60 * 60_000;
const settings: Show['draft'] = {
  blurb: 'b',
  description: 'd',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'ada.jpg', hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(292), mode: 'system' },
  analytics: true
};

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  const migrationsFolder = resolve('drizzle');
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-overlap-')));
  process.env.TURSO_DATABASE_URL = ':memory:';
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values(['u1', 'u2', 'u3'].map((id) => ({ id, name: id, email: `${id}@example.com` })));
  store = await import('../src/server/db/store');
  domains = await import('../src/server/domains');
  publish = await import('../src/server/publish');
  ({ platform } = await import('../src/server/platform'));
  ({ proofRecord } = await import('../src/server/domain-proof'));
});
beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-22T12:00:00.000Z'), toFake: ['Date', 'setTimeout', 'clearTimeout'] }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Vercel, for these shows: a name is on one project at a time, and is verified when asked about once its DNS is right. */
function simulatedHost(pointsHere: () => boolean) {
  const bindings = new Map<string, { project: string; verified: boolean }>();
  const builds: { id: string; project: string; url: string; ref?: string }[] = [];
  // The runs share a database, so no two may use the same id.
  const nextId = (project: string) => `dpl_${project}_${builds.length + 1}`;
  const notFound = () => Object.assign(new Error('Not found'), { statusCode: 404 });
  const hosting = {
    ensureProject: async ({ slug }) => `prj_${slug}`,
    deploy: async (project, files, _target, ref) => {
      const { url } = JSON.parse(String(files.find(({ file }) => file === 'starpod.json')!.data)) as { url: string };
      builds.push({ id: nextId(project), project, url, ref });
      return { id: builds.at(-1)!.id, url };
    },
    takeOffline: async (project, ref) => {
      builds.push({ id: nextId(project), project, url: 'offline', ref });
      return { id: builds.at(-1)!.id };
    },
    findDeployment: async (_project, ref) => builds.find((b) => b.ref === ref) ?? null,
    deploymentStatus: async () => ({ state: 'ready', url: 'https://build.example' }),
    productionDeployment: async (project) => {
      const last = builds.filter((b) => b.project === project).at(-1);
      return last ? { id: last.id, state: 'ready' } : null;
    },
    addDomain: async (project, name) => {
      const there = bindings.get(name);
      if (there?.project === project) return;
      if (there) throw Object.assign(new Error(`${name} is on ${there.project}`), { statusCode: 409 });
      bindings.set(name, { project, verified: false });
    },
    removeDomain: async (project, name) => {
      if (bindings.get(name)?.project === project) bindings.delete(name);
    },
    listDomains: async (project) => [...bindings].filter(([, b]) => b.project === project).map(([name]) => name),
    domainStatus: async (project, name) => {
      const binding = bindings.get(name);
      if (binding?.project !== project) throw notFound();
      binding.verified ||= pointsHere();
      return { verified: binding.verified, misconfigured: !pointsHere(), records: [{ type: 'CNAME', name: 'pod', value: 'cname.vercel-dns.com' }] };
    }
  } satisfies Partial<Hosting>;
  return { hosting: allInTurn(hosting, true), bindings, builds };
}

const SHOWS = ['a', 'b'] as const;
type Which = (typeof SHOWS)[number];
// Mostly one show: its requests are the ones that get in each other's way.
const which = fc.constantFrom<Which>('a', 'a', 'a', 'b');
const request = fc.oneof(
  { weight: 3, arbitrary: fc.record({ does: fc.constant('connect' as const), show: which }) },
  { weight: 2, arbitrary: fc.record({ does: fc.constant('check' as const), show: which }) },
  { weight: 3, arbitrary: fc.record({ does: fc.constant('remove' as const), show: which }) },
  { weight: 3, arbitrary: fc.record({ does: fc.constant('hourly' as const), show: which }) },
  { weight: 2, arbitrary: fc.record({ does: fc.constant('claim' as const), show: which }) },
  { weight: 2, arbitrary: fc.record({ does: fc.constant('plan' as const), show: which }) }
);
const rounds = fc.array(
  fc.record({ requests: fc.array(request, { minLength: 2, maxLength: 3, size: 'max' }), turns, pointsHere: fc.boolean(), later: fc.constantFrom(0, 0, HOUR, 8 * 24 * HOUR) }),
  { minLength: 1, maxLength: 3, size: 'max' }
);

type Rounds = typeof rounds extends fc.Arbitrary<infer T> ? T : never;
/** Orders that only the hourly pass puts right. */
const examples: [Rounds, string, Record<Which, boolean>][] = [
  // A connect stalls past its lease, and gives the host the name after a Remove took it off.
  [
    [{ requests: [{ does: 'connect', show: 'a' }, { does: 'remove', show: 'a' }], turns: [{ after: 8, to: 0, what: 'stall' }], pointsHere: false, later: 0 }],
    'pod.example.com',
    { a: true, b: false }
  ],
  // A Remove is killed once the host let go of the name, so the show still has it.
  [
    [
      { requests: [{ does: 'remove', show: 'a' }, { does: 'connect', show: 'a' }], turns: [], pointsHere: true, later: 0 },
      {
        requests: [{ does: 'connect', show: 'a' }, { does: 'remove', show: 'a' }, { does: 'hourly', show: 'a' }],
        turns: [{ after: 0, to: 0, what: 'switch' }, { after: 5, to: 0, what: 'die' }],
        pointsHere: false,
        later: 0
      }
    ],
    'pod.example.com',
    { a: false, b: false }
  ]
];

let runs = 0;
test('a domain ends up on the show that has it, and nowhere else', async () => {
  await fc.assert(
    fc.property(rounds, fc.constantFrom('pod.example.com', 'example.com'), fc.record({ a: fc.boolean(), b: fc.boolean() }), async (rounds, name, subscribed) => {
      const run = (runs += 1);
      const said: string[] = [];
      for (const method of ['error', 'warn'] as const) vi.spyOn(console, method).mockImplementation((...args) => void said.push(args.join(' ')));
      vi.stubGlobal('fetch', async () => new Response('<rss><channel><title>F</title><item><guid>ep-1</guid><title>One</title></item></channel></rss>'));
      let points = false;
      const host = simulatedHost(() => points);
      for (const [method, fn] of Object.entries(host.hosting)) vi.spyOn(platform.hosting, method as 'deploy').mockImplementation(fn as never);
      vi.spyOn(platform.dns, 'nameservers').mockResolvedValue([]);
      const ids = { a: `a${run}`, b: `b${run}` };
      const domain = `r${run}.${name}`.replace(/^(r\d+)\.example\.com$/, '$1example.com');
      const show = async (w: Which) => (await store.getShow(ids[w]))!;
      const owners = ['u1', 'u2', 'u3'];
      const proofs = new Set(SHOWS.flatMap((w) => owners.map((ownerId) => proofRecord({ id: ids[w], ownerId }, domain).value)));
      vi.spyOn(platform.dns, 'lookup').mockImplementation((async () => ({ a: [], aaaa: [], cname: [], txt: [...proofs] })) as never);
      for (const w of SHOWS) {
        await store.saveShow({
          id: ids[w], ownerId: w === 'a' ? 'u1' : 'u2', slug: ids[w],
          feed: { url: settings.rssFeed, title: 'F', description: '', people: [], fingerprint: 'g:1' },
          draft: settings, published: null, publication: null, projectId: `prj_${ids[w]}`, claimToken: null,
          plan: subscribed[w] ? { state: 'active', subscriptionId: 's' } : { state: 'trial' }
        });
        await host.hosting.addDomain(`prj_${ids[w]}`, `${ids[w]}.starpod.studio`);
        if (subscribed[w]) {
          await publish.refreshDeployment((await publish.deploy(await show(w))).id);
          expect((await show(w)).publication, 'it starts out published').toBeTruthy();
        }
      }
      const hourly = async (w: Which) => {
        await publish.refreshBuildingDeployments();
        const s = await store.getShow(ids[w]);
        if (!s) return;
        if (s.published && s.plan.state === 'active') await publish.redeployIfStale(s.id, s.feed.fingerprint);
        else if (s.plan.state !== 'active') await publish.takeOffline(s.id);
        await domains.reconcileDomains(s);
      };
      const history: string[] = [];
      let wrong = '';
      for (const [n, round] of rounds.entries()) {
        points = round.pointsHere;
        const planned: Record<string, () => Promise<unknown>> = {};
        for (const [i, { does, show: w }] of round.requests.entries()) {
          const before = await show(w);
          const start: Record<typeof does, () => Promise<unknown>> = {
            connect: async () => { const r = await domains.connectDomain(before, domain); return r.ok ? 'connected' : r.message; },
            check: async () => (await domains.refreshDomain(before, domain))?.state ?? 'none',
            remove: async () => { const r = await domains.removeDomain(before, domain); return r.ok ? 'removed' : r.message; },
            hourly: () => hourly(w),
            plan: async () => {
              await store.changePlan(ids[w], (plan) => (plan.state === 'active' ? { state: 'canceled', subscriptionId: 's' } : { state: 'active', subscriptionId: 's' }));
              await publish.syncWithPlan(ids[w]);
            },
            claim: async () => {
              const token = `t${run}-${n}-${i}`;
              if (!(await store.setClaimToken(ids[w], before.ownerId, token))) return 'no link';
              const to = owners.find((o) => o !== before.ownerId && !(o === 'u1' && w === 'b'))!;
              const claimed = await domains.handOver(ids[w], token, to);
              if (typeof claimed !== 'object') return claimed;
              const unfinished = (await store.domainsOf(ids[w])).filter((entry) => entry.domain.state !== 'live' && !entry.domain.kept);
              if (unfinished.length > 0) wrong ||= `${w} changed hands with the former owner's unfinished domain`;
              return 'claimed';
            }
          };
          planned[`${n}.${i} ${does} ${w}`] = start[does];
        }
        history.push(...(await together(planned, round.turns)));
        vi.setSystemTime(Date.now() + 3 * 60_000 + round.later);
      }
      history.push('calm');
      for (let i = 0; i < 4; i++) {
        vi.setSystemTime(Date.now() + HOUR);
        for (const w of SHOWS) await hourly(w).catch((error: unknown) => { if (i === 3) throw error; });
      }
      const twin = /^r\d+example\.com$/.test(domain) ? [`www.${domain}`] : [];
      for (const w of SHOWS) {
        const s = await show(w);
        const [entry] = await store.domainsOf(s.id);
        const bound = [...host.bindings].filter(([, b]) => b.project === s.projectId).map(([n]) => n).filter((n) => !n.endsWith('.starpod.studio'));
        const all = [domain, ...twin].sort();
        const attaching = entry?.domain.state === 'awaiting_dns' && Boolean(entry.domain.attaching);
        const lapsed = s.plan.state !== 'active';
        // As connectDomain has it: a trial that was never published may still gain a domain.
        const barred = lapsed && (Boolean(s.published) || publish.mayServe(s, await store.deploymentsOf(s.id)));
        const held = entry && !attaching && !(barred && entry.domain.state !== 'live' && !entry.domain.kept);
        if (held && String(bound.sort()) !== String(all)) wrong ||= `${w} has the domain (${JSON.stringify(entry.domain)}), but the host has ${bound} for it`;
        // What the owner was told holds, unless something they did later, or at the same time, changed it.
        const asked = rounds.flatMap((round) => round.requests.filter((q) => q.show === w).map((q) => q.does));
        const told = (what: string) => history.some((line) => new RegExp(`^\\d\\.\\d \\w+ ${w} ended: "${what}"`).test(line));
        const weekPassed = rounds.some((round) => round.later > 7 * 24 * HOUR);
        if (told('connected') && !entry && !weekPassed && !asked.some((does) => ['remove', 'claim', 'plan'].includes(does))) wrong ||= `${w} was told its domain is connected, and it has none`;
        if (told('removed') && entry && asked.filter((does) => does === 'connect').length < 2 && asked.lastIndexOf('remove') > asked.lastIndexOf('connect') && !history.some((line, i) => new RegExp(`${w} ended: "removed"`).test(line) && history.slice(i).some((l) => new RegExp(`connect ${w}: reserveDomain`).test(l)))) wrong ||= `${w} was told its domain is gone, and it has ${entry.name}`;
        if (!entry && bound.length > 0) wrong ||= `${w} has no domain, but the host has ${bound} for it`;
        if (s.publication && !lapsed) {
          const wants = await publish.siteUrl(s);
          const serves = host.builds.filter((b) => b.project === s.projectId).at(-1)?.url;
          if (serves !== wants) wrong ||= `${w} is at ${wants}, but its site was built for ${serves}`;
        }
      }
      const odd = [...said, ...history].filter((line) => /TypeError|SQLITE|ReferenceError/.test(line));
      if (odd.length > 0) wrong ||= odd[0];
      expect(wrong, `${history.join('\n')}\n`).toBe('');
    }),
    { ...OVERLAP_RUNS, examples }
  );
}, TIMEOUT);
