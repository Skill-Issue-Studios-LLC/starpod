// A show its owner deletes, while payments, Polar's deliveries, builds,
// uploads, domains, claims and hourly passes overlap with it in any order
// (overlap.ts). The hosting is the real adapter, on a simulated Vercel.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { Vercel } from '@vercel/sdk';
import type { APIContext } from 'astro';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';
import { canGoLive } from '../src/server/plan';
import type { Storage } from '../src/server/platform/types';
import { vercelHosting } from '../src/server/platform/vercel-hosting';
import { allInTurn, inTurn, OVERLAP_RUNS, together, turns } from './overlap';
import { fc, TIMEOUT } from './properties';
import { dice, HOUR, MINUTE, sdk, simulatedPolar, type PolarEvent, type Weather } from './simulated';

vi.mock('@polar-sh/sdk/2026-10', async (original) => ({
  ...(await original<typeof import('@polar-sh/sdk/2026-10')>()),
  createPolar: () => sdk.polar
}));
vi.mock('@vercel/functions', () => ({ waitUntil: () => {} }));
vi.mock('../src/server/db/store', async (original) => allInTurn(await original<object>(), false));

let store: typeof import('../src/server/db/store');
let db: typeof import('../src/server/db').db;
let t: typeof import('../src/server/db/schema');
let deletion: typeof import('../src/server/delete-show');
let billing: typeof import('../src/server/billing');
let checkout: typeof import('../src/server/checkout');
let domains: typeof import('../src/server/domains');
let publish: typeof import('../src/server/publish');
let limits: typeof import('../src/server/limits');
let platform: typeof import('../src/server/platform').platform;
let proofRecord: typeof import('../src/server/domain-proof').proofRecord;
let uploadPhoto: typeof import('../src/pages/api/shows/[id]/photo').POST;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  const migrationsFolder = resolve('drizzle');
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-overlap-')));
  process.env.TURSO_DATABASE_URL = ':memory:';
  ({ db } = await import('../src/server/db'));
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder });
  t = await import('../src/server/db/schema');
  await db.insert(t.user).values(['u1', 'u2'].map((id) => ({ id, name: id, email: `${id}@example.com` })));
  store = await import('../src/server/db/store');
  deletion = await import('../src/server/delete-show');
  billing = await import('../src/server/billing');
  checkout = await import('../src/server/checkout');
  domains = await import('../src/server/domains');
  publish = await import('../src/server/publish');
  limits = await import('../src/server/limits');
  ({ platform } = await import('../src/server/platform'));
  ({ proofRecord } = await import('../src/server/domain-proof'));
  ({ POST: uploadPhoto } = await import('../src/pages/api/shows/[id]/photo'));
});
beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-22T12:00:00.000Z'), toFake: ['Date', 'setTimeout', 'clearTimeout'] }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const failure = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

/** Vercel's API: a project goes with its builds and domains, and nothing can be put on one that is gone. */
function simulatedVercel() {
  type Project = { id: string; name: string; createdAt: number; domains: Set<string>; deployments: { uid: string; meta?: Record<string, string>; target?: string }[] };
  const projects: Project[] = [];
  let made = 0;
  const find = (idOrName: string) => projects.find((p) => p.id === idOrName || p.name === idOrName);
  const project = (idOrName: string) => {
    const found = find(idOrName);
    if (!found) throw failure(404, `No project ${idOrName}`);
    return found;
  };
  const domainOf = (idOrName: string, name: string) => {
    if (!project(idOrName).domains.has(name)) throw failure(404, `No domain ${name}`);
    return { name, apexName: name.split('.').slice(-2).join('.'), verified: true };
  };
  const api = {
    projects: allInTurn({
      getProject: async ({ idOrName }: { idOrName: string }) => {
        const { deployments, ...found } = project(idOrName);
        const last = deployments.find((d) => d.target === 'production');
        return { ...found, targets: { production: last && { id: last.uid, readyState: 'READY' } } };
      },
      createProject: async ({ requestBody: { name } }: { requestBody: { name: string } }) => {
        if (find(name)) throw failure(409, `There is a project ${name}`);
        projects.push({ id: `prj_${++made}`, name, createdAt: Date.now(), domains: new Set(), deployments: [] });
        return projects.at(-1)!;
      },
      deleteProject: async ({ idOrName }: { idOrName: string }) => void projects.splice(projects.indexOf(project(idOrName)), 1),
      getProjectDomain: async ({ idOrName, domain }: { idOrName: string; domain: string }) => domainOf(idOrName, domain),
      addProjectDomain: async ({ idOrName, requestBody: { name } }: { idOrName: string; requestBody: { name: string } }) => {
        const to = project(idOrName);
        if (projects.some((p) => p.domains.has(name))) throw failure(409, `${name} is taken`);
        to.domains.add(name);
      },
      removeProjectDomain: async ({ idOrName, domain }: { idOrName: string; domain: string }) => {
        domainOf(idOrName, domain);
        project(idOrName).domains.delete(domain);
      },
      getProjectDomains: async ({ idOrName }: { idOrName: string }) => ({ domains: [...project(idOrName).domains].map((name) => ({ name })) })
    }, true),
    domains: allInTurn({ getDomainConfig: async () => ({ misconfigured: false, recommendedIPv4: [], recommendedCNAME: [] }) }, true),
    deployments: allInTurn({
      createDeployment: async ({ requestBody }: { requestBody: { project: string; meta?: Record<string, string>; target?: string } }) => {
        const uid = `dpl_${++made}`;
        project(requestBody.project).deployments.unshift({ uid, meta: requestBody.meta, target: requestBody.target });
        return { id: uid, url: `${uid}.example` };
      },
      getDeployments: async ({ projectId }: { projectId: string }) => ({ deployments: project(projectId).deployments }),
      getDeployment: async ({ idOrUrl }: { idOrUrl: string }) => {
        if (!projects.some((p) => p.deployments.some((d) => d.uid === idOrUrl))) throw failure(404, `No deployment ${idOrUrl}`);
        return { readyState: 'READY', url: `${idOrUrl}.example` };
      }
    }, true)
  };
  return { projects, hosting: vercelHosting(api as unknown as Vercel, 'team_1', 'starpod.studio', 'token') };
}

const request = fc.oneof(
  { weight: 5, arbitrary: fc.record({ does: fc.constant('delete' as const) }) },
  { weight: 3, arbitrary: fc.record({ does: fc.constant('hourly' as const) }) },
  { weight: 3, arbitrary: fc.record({ does: fc.constant('subscribe' as const) }) },
  { weight: 3, arbitrary: fc.record({ does: fc.constant('deliver' as const), which: fc.nat({ max: 3 }) }) },
  { weight: 2, arbitrary: fc.record({ does: fc.constant('publish' as const) }) },
  { weight: 2, arbitrary: fc.record({ does: fc.constant('preview' as const) }) },
  { weight: 1, arbitrary: fc.record({ does: fc.constant('upload' as const) }) },
  { weight: 2, arbitrary: fc.record({ does: fc.constant('connect' as const) }) },
  { weight: 1, arbitrary: fc.record({ does: fc.constant('claim' as const) }) },
  { weight: 1, arbitrary: fc.record({ does: fc.constant('cancel' as const) }) },
  { weight: 2, arbitrary: fc.record({ does: fc.constant('reuse the address' as const) }) }
);
const rounds = fc.array(
  fc.record({ requests: fc.array(request, { minLength: 2, maxLength: 3, size: 'max' }), turns, later: fc.constantFrom(0, 0, HOUR, 26 * HOUR) }),
  { minLength: 1, maxLength: 4, size: 'max' }
);

type Rounds = typeof rounds extends fc.Arbitrary<infer T> ? T : never;
/** The show when the requests start. `leaving`: its owner deleted it a day ago, and paid for it right before. */
type Stage = 'new' | 'live' | 'ended' | 'leaving';
/** A payment lands around a deleted show's last hourly pass, and Polar can't be reached to revoke it. */
const examples: [Rounds, Stage, number, Weather][] = [
  // The pass has asked Polar already, and is about to let the row go: it has to stay.
  [
    [
      {
        requests: [{ does: 'hourly' }, { does: 'subscribe' }, { does: 'deliver', which: 0 }],
        turns: [{ after: 7, to: 0, what: 'switch' }, { after: 4, to: 0, what: 'unsent' }],
        later: 0
      }
    ],
    'leaving',
    0,
    'calm'
  ],
  // The row has gone: Polar has to be told, so that it sends the event again.
  [
    [
      { requests: [{ does: 'hourly' }, { does: 'subscribe' }], turns: [], later: 0 },
      { requests: [{ does: 'deliver', which: 0 }], turns: [{ after: 2, to: 0, what: 'unsent' }], later: 0 }
    ],
    'leaving',
    0,
    'calm'
  ]
];

/** How often each thing happened, for a look at whether the runs reach what they should: OVERLAP_COUNTS=1. */
const counts: Record<string, number> = {};
const counted = (what: string) => (counts[what] = (counts[what] ?? 0) + 1);

let runs = 0;
test('a deleted show leaves nothing behind and is paid for by nobody, and any other keeps what it has', async () => {
  await fc.assert(
    fc.property(rounds, fc.constantFrom<Stage>('new', 'live', 'ended', 'leaving'), fc.nat(), fc.constantFrom<Weather>('rough', 'calm'), async (rounds, stage, seed, during) => {
      const said: string[] = [];
      for (const method of ['error', 'warn'] as const) vi.spyOn(console, method).mockImplementation((...args) => void said.push(args.map(String).join(' ')));
      vi.stubGlobal('fetch', async () => new Response('<rss><channel><title>F</title><item><guid>ep-1</guid><title>One</title></item></channel></rss>'));
      // The limits count what an account did in earlier runs too.
      for (const table of [t.deployment, t.domain, t.show]) await db.delete(table);
      const id = `d${(runs += 1)}`;
      const slug = id;
      const domain = `pod.${id}.com`;
      const settings: Show['draft'] = {
        blurb: 'b', description: 'd', people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'ada.jpg', hosting: {}, exceptions: {} }], sponsors: [], platforms: {}, rssFeed: 'https://example.com/feed.xml', theme: { accent: hue(292), mode: 'system' }, analytics: true
      };
      const makeShow = async (id: string, ownerId: string) => {
        await store.saveShow({
          id, ownerId, slug, feed: { url: settings.rssFeed, title: 'F', description: '', people: [], fingerprint: 'g:1' },
          draft: settings, published: null, publication: null, projectId: null, claimToken: null, plan: { state: 'trial' }
        });
        await db.update(t.show).set({ createdBy: ownerId }).where(eq(t.show.id, id));
      };
      await makeShow(id, 'u1');

      const vercel = simulatedVercel();
      for (const [method, fn] of Object.entries(vercel.hosting)) vi.spyOn(platform.hosting, method as 'deploy').mockImplementation(fn as never);
      const images = new Set<string>();
      const storage: Storage = allInTurn({
        putImage: async (name: string) => (images.add(name), name),
        listImages: async (prefix: string) => [...images].filter((name) => name.startsWith(prefix)),
        deleteImages: async (urls: string[]) => urls.forEach((url) => images.delete(url))
      }, true);
      for (const [method, fn] of Object.entries(storage)) vi.spyOn(platform.storage, method as 'putImage').mockImplementation(fn as never);
      vi.spyOn(platform.dns, 'nameservers').mockResolvedValue([]);
      const proofs = ['u1', 'u2'].map((ownerId) => proofRecord({ id, ownerId }, domain).value);
      vi.spyOn(platform.dns, 'lookup').mockImplementation((async () => ({ a: [], aaaa: [], cname: [], txt: proofs })) as never);

      let weather: Weather = 'calm';
      const buyer = { showId: id, ownerId: 'u1' };
      const polar = simulatedPolar({ dice: dice(seed), weather: () => weather, pass: (ms) => void vi.setSystemTime(Date.now() + ms) }, buyer);
      for (const name of ['readSubscriptions', 'checkoutSubscription', 'setFreeDays', 'checkoutState', 'boughtWith', 'revokeSubscription', 'openSubscriptions'] as const) {
        vi.spyOn(platform.billing, name).mockImplementation(inTurn(name, true, polar.billing[name] as never) as never);
      }
      const onTheirWay: PolarEvent[] = [];
      const atPolar = inTurn('(at Polar)', false, async (change: () => PolarEvent | undefined) => {
        const event = change();
        if (event) onTheirWay.push(event);
        return event?.data.id;
      });
      // In turn, since checking the signature takes as long as it takes: the same turns have to give the same order.
      const read = inTurn('parseWebhook', true, (event: PolarEvent) => polar.billing.parseWebhook(polar.request(event)));
      const deliver = async (event: PolarEvent) => {
        try {
          await billing.handleBillingEvent((await read(event))!);
          if (onTheirWay.includes(event)) onTheirWay.splice(onTheirWay.indexOf(event), 1);
        } finally {
          onTheirWay.push(...polar.ownEvents());
        }
        await billing.syncAfterBilling(id);
        return `${event.type} of ${event.data.id} saved`;
      };
      const hourly = async () => {
        await deletion.finishDeletions();
        await publish.refreshBuildingDeployments();
        for (const show of await store.publishedShows()) {
          if (canGoLive(show.plan)) await publish.redeployIfStale(show.id, show.feed.fingerprint);
          else await publish.takeOffline(show.id);
        }
        for (const show of await store.showsToReconcile()) await domains.reconcileDomains(show);
      };

      const next = `${id}-next`;
      let deleted = false;
      const history: string[] = [];
      let wrong = '';
      const start: Record<Rounds[number]['requests'][number]['does'], (show: Show, which: number) => Promise<unknown>> = {
        delete: async (show) => ((await deletion.deleteForOwner(show)) ? 'deleted' : 'refused'),
        hourly,
        subscribe: async (show) => {
          if (!show) return atPolar(() => polar.finishBuying(true));
          if (canGoLive(show.plan) || show.plan.state === 'paused') return 'no checkout';
          const url = await checkout.checkoutUrl(show, 'a@example.com', 'https://starpod.dev/app/x');
          if (!url || url.endsWith('?subscribed=1')) return url;
          // The bank answers later, and the show may be gone by then.
          let started = false;
          await atPolar(() => void (started = polar.startToBuy(url)));
          return started ? atPolar(() => polar.finishBuying(true)) : 'closed';
        },
        deliver: async (_show, which) => (onTheirWay.length > 0 ? deliver(onTheirWay[which % onTheirWay.length]) : 'nothing'),
        publish: async (show) => publish.refreshDeployment((await publish.deploy(show)).id),
        preview: async (show) => {
          const reserved = await limits.startPreview({ id: show.ownerId, email: `${show.ownerId}@example.com` }, show);
          return reserved.ok ? publish.refreshDeployment((await publish.deployPreview(show, show.draft, reserved.reserved)).id) : reserved.message;
        },
        upload: async (show) => {
          // Read already: how long that takes would change the order.
          const photo = Object.assign(new File([], 'a.png', { type: 'image/png' }), { arrayBuffer: async () => new ArrayBuffer(4) });
          const answer = await uploadPhoto({
            params: { id },
            request: { formData: async () => new Map([['photo', photo]]) },
            locals: { signedIn: { user: { id: show.ownerId, email: `${show.ownerId}@example.com` } } }
          } as unknown as APIContext);
          return answer.status;
        },
        connect: async (show) => { const r = await domains.connectDomain(show, domain); return r.ok ? 'connected' : r.message; },
        claim: async (show) => {
          const token = `tok-${id}-${history.length}`;
          if (!(await store.setClaimToken(id, show.ownerId, token))) return 'no link';
          const claimed = await domains.handOver(id, token, show.ownerId === 'u1' ? 'u2' : 'u1');
          return typeof claimed === 'object' ? 'claimed' : claimed;
        },
        cancel: async () => atPolar(() => { const [s] = polar.notEnded(); return s && polar.change(s.id, 'canceled'); }),
        'reuse the address': async () => {
          if (await store.slugTaken(slug)) return 'taken';
          await makeShow(next, 'u2');
          return publish.projectOf((await store.getShow(next))!);
        }
      };
      const now = async () => (await store.getShow(id))!;
      const page = async () => (await checkout.checkoutUrl(await now(), 'a@example.com', 'https://starpod.dev/app/x'))!;
      if (stage !== 'new') {
        await deliver(polar.buy(await page())!);
        await publish.refreshDeployment((await publish.deploy(await now())).id);
        await start.upload(await now(), 0);
        await start.connect(await now(), 0);
        expect(await now(), 'it starts out published').toMatchObject({ plan: { state: 'active' }, publication: { build: 1 } });
      }
      if (stage === 'ended' || stage === 'leaving') await deliver(polar.change(polar.notEnded()[0].id, 'canceled')!);
      if (stage === 'leaving') {
        expect(polar.startToBuy(await page())).toBe(true);
        expect(await store.markDeleted(id, 'u1')).toBe(true);
        deleted = true;
        vi.setSystemTime(Date.now() + 25 * HOUR);
      }
      weather = during;
      for (const [n, round] of rounds.entries()) {
        const planned: Record<string, () => Promise<unknown>> = {};
        for (const [i, r] of round.requests.entries()) {
          planned[`${n}.${i} ${r.does}`] = async () => {
            const show = await store.getShow(id);
            if (!show && !['hourly', 'subscribe', 'deliver', 'cancel', 'reuse the address'].includes(r.does)) return 'no show';
            // What fails, its user or Polar or the next pass tries again.
            const answer = await start[r.does](show as Show, 'which' in r ? r.which : 0).catch((error: unknown) => `failed: ${error}`);
            counted(`${r.does}: ${typeof answer === 'string' ? answer.replace(/[a-z]*_?\d+/g, '#').slice(0, 60) : typeof answer}`);
            return answer;
          };
        }
        history.push(...(await together(planned, round.turns)));
        // As it is stored: a deletion that was killed may have marked it first.
        const there = Boolean(await store.getShow(id));
        if (deleted && there) wrong ||= 'a deleted show is back';
        if (!there && !deleted && !history.some((line) => line.endsWith('delete: markDeleted'))) wrong ||= 'a show nobody deleted is gone';
        deleted = !there;
        // Its row keeps the plan it was deleted with: one that is paying, or can again, holds a deletion off.
        const [row] = await db.select({ plan: t.show.planState }).from(t.show).where(eq(t.show.id, id));
        if (deleted && row && !['trial', 'canceled'].includes(row.plan)) wrong ||= `a deleted show’s plan is ${row.plan}`;
        vi.setSystemTime(Date.now() + 5 * MINUTE + round.later);
      }

      history.push('calm');
      weather = 'calm';
      onTheirWay.push(...polar.ownEvents());
      for (let tries = 0; onTheirWay.length > 0; tries++) {
        if (tries > 200) { wrong ||= 'an event is never saved'; break; }
        vi.setSystemTime(Date.now() + 5 * MINUTE);
        const event = onTheirWay[tries % onTheirWay.length];
        await deliver(event).catch((error: unknown) => history.push(`to be sent again: ${error}`));
      }
      for (let i = 0; i < 3; i++) {
        vi.setSystemTime(Date.now() + HOUR);
        await hourly().catch((error: unknown) => { if (i === 2) throw error; });
      }
      const show = await store.getShow(id);
      // Its owner tries again, if its setup stopped halfway.
      const unfinished = await store.getShow(next);
      if (unfinished) await publish.projectOf(unfinished);
      const newcomer = await store.getShow(next);
      const projectsNow = () => vercel.projects.filter((p) => p.id !== newcomer?.projectId);
      const left = polar.notEnded();
      if (deleted) {
        counted('ended: deleted');
        if (show) wrong ||= 'a deleted show is there';
        if (projectsNow().length > 0) wrong ||= `a deleted show has ${projectsNow().map((p) => p.id)}`;
        if (images.size > 0) wrong ||= `a deleted show has ${[...images]}`;
        if ((await store.domainsOf(id)).length > 0) wrong ||= 'a deleted show has its domain';
        if (left.length > 0) wrong ||= `somebody pays for a deleted show: ${left.map((s) => s.id)}`;
        vi.setSystemTime(Date.now() + 26 * HOUR);
        await hourly();
        if ((await store.deletedShows(id)).length > 0) wrong ||= 'a deleted show’s address never comes free';
        const builds = await db.select({ id: t.deployment.id }).from(t.deployment).where(eq(t.deployment.showId, id));
        if (builds.length > 0) wrong ||= 'a deleted show’s builds are still recorded';
      } else {
        counted('ended: kept');
        if (!show) throw new Error('A show that was there after the last round is gone');
        if (show.projectId && !vercel.projects.some((p) => p.id === show.projectId)) wrong ||= 'a show nobody deleted lost its project';
        if (canGoLive(show.plan) !== left.length > 0) wrong ||= `the plan is ${show.plan.state}, and Polar has ${left.map((s) => s.id)}`;
      }
      if (newcomer) {
        counted('ended: address reused');
        const its = vercel.projects.find((p) => p.id === newcomer.projectId);
        if (!its?.domains.has(`${slug}.starpod.studio`)) wrong ||= 'the next show at the address lost its project';
      }
      const odd = [...said, ...history].filter((line) => /TypeError|SQLITE|ReferenceError/.test(line));
      if (odd.length > 0) wrong ||= odd[0];
      expect(wrong, `${history.join('\n')}\n${said.join('\n')}\n`).toBe('');
    }),
    { ...OVERLAP_RUNS, examples }
  );
  if (process.env.OVERLAP_COUNTS) process.stderr.write(Object.entries(counts).sort(([, a], [, b]) => b - a).map(([what, n]) => `${n}\t${what}`).join('\n') + '\n');
}, TIMEOUT);
