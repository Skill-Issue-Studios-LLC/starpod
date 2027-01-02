// What an owner asks for, with each step of it failing in turn: every
// statement the database runs and every call to the host, storage, mail and a
// webhook fails once before it is done, and once after, with its answer lost.
// Whatever fails, we never say something was done that wasn't, and asking
// again a few minutes later gets it done.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { APIContext, APIRoute } from 'astro';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { hue, type Show, type ShowSettings } from '../src/server/model';

const background: Promise<unknown>[] = [];
vi.mock('@vercel/functions', () => ({ waitUntil: (work: Promise<unknown>) => void background.push(work.catch(() => {})) }));

type How = 'unsent' | 'lost';
/** The steps a request has taken, and which of them fails. Outside a request, none is counted. */
let steps: string[] | undefined;
let failing: { at: number; how: How } | undefined;

const step =
  <A extends unknown[], R>(name: (...args: NoInfer<A>) => string, take: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    const how = steps && steps.push(name(...args)) - 1 === failing?.at ? failing.how : undefined;
    if (how === 'unsent') throw new Error('A test had this step fail');
    const answer = await take(...args);
    if (how === 'lost') throw new Error('A test lost the answer of this step');
    return answer;
  };

/** Makes each of an object's methods a step. */
function takeInSteps(of: object, methods: string[], name: (method: string, args: unknown[]) => string) {
  const object = of as Record<string, (...args: unknown[]) => Promise<unknown>>;
  for (const method of methods) object[method] = step((...args) => name(method, args), object[method].bind(object));
}

let db: typeof import('../src/server/db').db;
let t: typeof import('../src/server/db/schema');
let store: typeof import('../src/server/db/store');
let platform: typeof import('../src/server/platform').platform;
let fakeControls: typeof import('../src/server/platform').fakeControls;
let publish: typeof import('../src/server/publish');
let deletion: typeof import('../src/server/delete-show');
let imagesOf: typeof import('../src/server/photos').imagesOf;
let domains: typeof import('../src/server/domains');
let signIn: (email: string) => Promise<boolean>;
let routes: Record<'shows' | 'show' | 'draft' | 'publish' | 'photo' | 'webhook' | 'claimLink' | 'claim', Partial<Record<'POST' | 'PUT' | 'DELETE', APIRoute>>>;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  const migrationsFolder = resolve('drizzle');
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-steps-')));
  process.env.TURSO_DATABASE_URL = 'file:steps.db';
  ({ db } = await import('../src/server/db'));
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder });
  t = await import('../src/server/db/schema');
  store = await import('../src/server/db/store');
  ({ platform, fakeControls } = await import('../src/server/platform'));
  publish = await import('../src/server/publish');
  deletion = await import('../src/server/delete-show');
  ({ imagesOf } = await import('../src/server/photos'));
  domains = await import('../src/server/domains');
  const { auth } = await import('../src/server/auth');
  const { sendSignInLink } = await import('../src/server/sign-in-link');
  signIn = (email) => sendSignInLink(auth, new Request('http://localhost:4321/sign-in', { method: 'POST', headers: { origin: 'http://localhost:4321' } }), email);
  const at = '../src/pages/api';
  routes = {
    shows: await import(`${at}/shows/index.ts`),
    show: await import(`${at}/shows/[id]/index.ts`),
    draft: await import(`${at}/shows/[id]/draft.ts`),
    publish: await import(`${at}/shows/[id]/publish.ts`),
    photo: await import(`${at}/shows/[id]/photo.ts`),
    webhook: await import(`${at}/shows/[id]/contact-webhook.ts`),
    claimLink: await import(`${at}/shows/[id]/claim.ts`),
    claim: await import(`${at}/claim/[token].ts`)
  };

  const sql = (statement: unknown) => {
    const text = typeof statement === 'string' ? statement : ((statement as { sql?: string })?.sql ?? String(statement));
    return text.replace(/\s+/g, ' ').slice(0, 90);
  };
  takeInSteps(db.$client, ['execute', 'batch', 'transaction'], (method, [first]) => `database ${method}: ${Array.isArray(first) ? first.map(sql).join('; ') : sql(first)}`);
  for (const [name, system] of Object.entries({ hosting: platform.hosting, storage: platform.storage, mailer: platform.mailer, billing: platform.billing })) {
    takeInSteps(system, Object.keys(system), (method) => `${name}.${method}`);
  }
});

const posted: string[] = [];
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-22T12:00:00.000Z'), toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  for (const method of ['error', 'warn', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  vi.stubGlobal(
    'fetch',
    step(
      () => 'fetch',
      async (url: string | URL | Request, init?: RequestInit) => {
        if (init?.method !== 'POST') return new Response('<rss><channel><title>F</title><item><guid>ep-1</guid><title>One</title></item></channel></rss>');
        posted.push(String(url));
        return new Response(null, { status: 204 });
      }
    )
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const MINUTES = 60_000;

/** Its answer, or the 500 that Astro gives for what it throws. Time passes while it waits. */
async function answerOf(ask: () => Promise<Response>): Promise<Response> {
  let answer: Response | undefined;
  void (async () => {
    answer = await ask().catch((error: unknown) => new Response(String(error), { status: 500 }));
    await Promise.all(background.splice(0));
  })();
  while (!answer || background.length > 0) {
    await new Promise((done) => setImmediate(done));
    await vi.advanceTimersByTimeAsync(250);
  }
  return answer;
}

type Scene = { show: Show; owner: string; other: string; n: number };
type Asked = {
  /** Gets the show to where the owner asks. */
  before?: (scene: Scene) => Promise<unknown>;
  ask: (scene: Scene) => Promise<Response>;
  /** What is missing of what was asked for; nothing once it is done. */
  missing: (scene: Scene) => Promise<string | undefined>;
  /** The answer, when asked again, of something that turns out to be done already. */
  doneAlready?: number;
};

const settings = (blurb = 'b'): ShowSettings => ({
  blurb, description: 'd', people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'ada.jpg', hosting: {}, exceptions: {} }], sponsors: [], platforms: {}, rssFeed: 'https://feeds.example/f.xml', theme: { accent: hue(292), mode: 'system' }, analytics: true
});

const call = (route: APIRoute | undefined, user: string, params: Record<string, string>, body?: unknown) =>
  Promise.resolve(
    route!({
      params,
      request: new Request('http://localhost:4321/', { method: 'POST', body: body instanceof FormData ? body : JSON.stringify(body ?? null) }),
      url: new URL('http://localhost:4321/'),
      locals: { signedIn: { user: { id: user, email: `${user}@example.com` } } },
      redirect: (location: string, status: number) => new Response(null, { status, headers: { location } })
    } as unknown as APIContext)
  );

const of = ({ show }: Scene) => ({ id: show.id });
const now = async ({ show }: Scene) => store.getShow(show.id);
const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'));
const domainOf = ({ n }: Scene) => `show${n}.com`;
const hostHas = async (scene: Scene) => {
  const project = (await now(scene))?.projectId;
  return Boolean(project) && (await platform.hosting.listDomains(project!)).includes(domainOf(scene));
};

const asked: Record<string, Asked> = {
  'a sign-in link': {
    ask: async ({ owner }) => new Response(null, { status: (await signIn(`${owner}@example.com`)) ? 200 : 429 }),
    missing: async ({ owner }) => {
      const link = await fakeControls.signInLink!(`${owner}@example.com`);
      if (!link) return 'no link was sent';
      const { auth } = await import('../src/server/auth');
      const opened = await auth.handler(new Request(link));
      return opened.headers.get('set-cookie') ? undefined : 'the link signs nobody in';
    }
  },
  'a new show': {
    ask: ({ owner, n }) => call(routes.shows.POST, owner, {}, { url: `https://feeds.example/${n}.xml`, slug: `new-${n}` }),
    missing: async ({ n }) => ((await store.slugTaken(`new-${n}`)) ? undefined : 'there is no such show'),
    doneAlready: 409
  },
  'an edit to be saved': {
    ask: (scene) => call(routes.draft.PUT, scene.owner, of(scene), settings('new')),
    missing: async (scene) => ((await now(scene))?.draft.blurb === 'new' ? undefined : 'the edit isn’t saved')
  },
  'the site to be published': {
    before: ({ show }) => store.saveShow({ ...show, plan: { state: 'active', subscriptionId: `sub_${show.id}` } as Show['plan'] }),
    ask: (scene) => call(routes.publish.POST, scene.owner, of(scene), settings()),
    missing: async (scene) => {
      vi.setSystemTime(Date.now() + MINUTES);
      await publish.refreshBuildingDeployments();
      return (await now(scene))?.published ? undefined : 'nothing is published';
    }
  },
  'a picture to be stored': {
    ask: (scene) => {
      const form = new FormData();
      form.set('photo', new File([PNG], 'a.png', { type: 'image/png' }));
      return call(routes.photo.POST, scene.owner, of(scene), form);
    },
    missing: async ({ show }) => ((await imagesOf(show.id)).length > 0 ? undefined : 'no picture is stored')
  },
  'messages sent to a webhook': {
    ask: (scene) => call(routes.webhook.PUT, scene.owner, of(scene), { url: 'https://hooks.example/1' }),
    missing: async ({ show }) => {
      const [row] = await db.select().from(t.show).where(eq(t.show.id, show.id));
      return JSON.stringify(row).includes('https://hooks.example/1') ? undefined : 'the webhook isn’t saved';
    }
  },
  'a claim link': {
    ask: (scene) => call(routes.claimLink.POST, scene.owner, of(scene)),
    missing: async (scene) => ((await now(scene))?.claimToken ? undefined : 'there is no link')
  },
  'a claim link withdrawn': {
    before: ({ show, owner }) => store.setClaimToken(show.id, owner, `token-${show.id}`),
    ask: (scene) => call(routes.claimLink.DELETE, scene.owner, of(scene)),
    missing: async (scene) => ((await now(scene))?.claimToken ? 'the link still works' : undefined)
  },
  'a show to be claimed': {
    before: ({ show, owner }) => store.setClaimToken(show.id, owner, `token-${show.id}`),
    ask: async ({ show, other }) => {
      const answer = await call(routes.claim.POST, other, { token: `token-${show.id}` });
      // Sent back to the claim page, which says why.
      return answer.headers.get('location')?.startsWith('/app/') ? new Response() : new Response(null, { status: 409 });
    },
    missing: async (scene) => ((await now(scene))?.ownerId === scene.other ? undefined : 'the show isn’t theirs'),
    doneAlready: 409
  },
  'a domain to be connected': {
    before: async ({ show, n }) => {
      const { proofRecord } = await import('../src/server/domain-proof');
      const record = proofRecord(show, `show${n}.com`);
      await fakeControls.addTxtRecord!(`${record.name}.show${n}.com`, record.value);
    },
    ask: async (scene) => {
      const result = await domains.connectDomain(scene.show, domainOf(scene));
      // While it is `proving`, the page says it isn't set up yet.
      return new Response(null, { status: !result.ok ? result.status : result.value.proving ? 503 : 201 });
    },
    missing: async (scene) => {
      const entry = await store.getDomain(domainOf(scene));
      if (entry?.showId !== scene.show.id) return 'the domain isn’t the show’s';
      return (await hostHas(scene)) ? undefined : 'the host doesn’t have it';
    }
  },
  'a domain to be removed': {
    before: async (scene) => {
      await asked['a domain to be connected'].before!(scene);
      await domains.connectDomain(scene.show, domainOf(scene));
    },
    ask: async (scene) => {
      const result = await domains.removeDomain(scene.show, domainOf(scene));
      return new Response(null, { status: result.ok ? 204 : result.status });
    },
    missing: async (scene) => {
      if (await store.getDomain(domainOf(scene))) return 'the show still has it';
      return (await hostHas(scene)) ? 'the host still has it' : undefined;
    },
    doneAlready: 404
  },
  'a show to be deleted': {
    before: async (scene) => {
      await platform.hosting.addDomain(await publish.projectOf(scene.show), domainOf(scene));
      await asked['a picture to be stored'].ask(scene);
    },
    ask: (scene) => call(routes.show.DELETE, scene.owner, of(scene), { confirm: scene.show.slug }),
    missing: async (scene) => {
      if (await now(scene)) return 'the show is there';
      // The hourly pass finishes what the request couldn't, once the locks it left have lapsed.
      vi.setSystemTime(Date.now() + 5 * MINUTES);
      await deletion.finishDeletions();
      if ((await imagesOf(scene.show.id)).length > 0) return 'its picture is still stored';
      return (await platform.hosting.listDomains(scene.show.projectId!)).length > 0 ? 'its project is still there' : undefined;
    },
    doneAlready: 404
  }
};

let scenes = 0;
async function sceneFor({ before }: Asked): Promise<Scene> {
  const n = (scenes += 1);
  const [owner, other] = [`owner${n}`, `other${n}`];
  await db.insert(t.user).values([owner, other].map((id) => ({ id, name: id, email: `${id}@example.com` })));
  const show: Show = {
    id: `s${n}`, ownerId: owner, slug: `show-${n}`, feed: { url: `https://feeds.example/f.xml`, title: 'F', description: '', people: [], fingerprint: 'g:1' },
    draft: settings(), published: null, publication: null, projectId: null, claimToken: null, plan: { state: 'trial' }
  };
  await store.saveShow(show);
  const scene = { show, owner, other, n };
  await answerOf(async () => (await before?.(scene), new Response()));
  scene.show = (await store.getShow(show.id))!;
  return scene;
}

test.for(Object.entries(asked))('%s: nothing is said to be done that isn’t, and asking again does it', { timeout: 60_000 }, async ([, what]) => {
  const wrong: string[] = [];
  let count = 1;
  for (let at = -1; at < count; at++) {
    for (const how of at < 0 ? [undefined] : (['unsent', 'lost'] as const)) {
      const scene = await sceneFor(what);
      steps = [];
      failing = how && { at, how };
      const answer = await answerOf(() => what.ask(scene));
      const taken = steps;
      steps = failing = undefined;
      if (at < 0) {
        count = taken.length;
        expect(answer.status, 'with nothing failing').toBeLessThan(400);
        expect(await what.missing(scene), 'with nothing failing').toBeUndefined();
        continue;
      }
      const where = `${taken[at]} (${how}), answered ${answer.status}`;
      const first = await what.missing(scene);
      if (answer.ok && first) wrong.push(`${where}: said it was done, but ${first}`);
      vi.setSystemTime(Date.now() + 5 * MINUTES);
      const again = await answerOf(() => what.ask(scene));
      if (!again.ok && !(again.status === what.doneAlready && !first)) wrong.push(`${where}: asked again, answered ${again.status} ${await again.text()}`);
      const second = await what.missing(scene);
      if (second) wrong.push(`${where}: asked again, but ${second}`);
    }
  }
  expect(wrong).toEqual([]);
});
