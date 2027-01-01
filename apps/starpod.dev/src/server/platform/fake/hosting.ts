import type { DnsRecord, Target } from '../../model';
import { emptyLookup } from '../../../lib/dns-check';
import { everyStep } from '../../../lib/visits';
import { apexOf } from '../../../lib/domain-name';
import type { Dns, Hosting, SiteFile } from '../types';
import { readState, updateState } from './state';

const FILE = '.data/fake-hosting.json';
const BUILD_MS = 4000;

type State = {
  projects: Record<string, string>;
  /** `siteUrl` is the url the deployed starpod.json was built for. */
  deployments: Record<
    string,
    { projectId: string; target: Target; createdAt: number; siteUrl?: string; offline?: true; ref?: string }
  >;
  domains: Record<string, { projectId: string; verified: boolean; redirectTo?: string }>;
  /** Projects whose visits are counted. */
  counting?: Record<string, true>;
  /** TXT records in public DNS, by full host name. */
  txt?: Record<string, string[]>;
};
const empty: State = { projects: {}, deployments: {}, domains: {} };
const read = () => readState(FILE, empty);
const update = (change: (state: State) => State) => updateState(FILE, empty, change);

const id = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;

// The real host asks Vercel instead.
const recordsFor = (name: string): DnsRecord[] => {
  const apex = apexOf(name);
  return name === apex
    ? [{ type: 'A', name: '@', value: '76.76.21.21' }]
    : [{ type: 'CNAME', name: name.slice(0, -(apex.length + 1)), value: 'cname.vercel-dns.com' }];
};

const siteUrlOf = (files: SiteFile[]) => {
  const config = files.find((file) => file.file === 'starpod.json');
  return typeof config?.data === 'string'
    ? (JSON.parse(config.data) as { url?: string }).url
    : undefined;
};

/**
 * Flips a domain, and the www twin that redirects to it, to verified: what
 * setting the DNS records does for real.
 */
export async function verifyFakeDomain(name: string): Promise<boolean> {
  if (!(await read()).domains[name]) return false;
  await update((state) => ({
    ...state,
    domains: Object.fromEntries(
      Object.entries(state.domains).map(([domain, entry]) => [
        domain,
        domain === name || entry.redirectTo === name ? { ...entry, verified: true } : entry
      ])
    )
  }));
  return true;
}

/** Adds a TXT record to the fake DNS: what the customer does at their registrar. */
export async function addFakeTxtRecord(host: string, value: string): Promise<void> {
  await update((state) => ({
    ...state,
    txt: { ...state.txt, [host]: [...(state.txt?.[host] ?? []), value] }
  }));
}

/**
 * Public DNS for the fake host. A verified domain answers with its records.
 * Until then, a few name prefixes act out what goes wrong for real, for
 * tests and screenshots: "stray…" keeps an old A and AAAA record,
 * "cloudflare…" sits behind Cloudflare's proxy, and "godaddy…",
 * "namecheap…" and "squarespace…" use that provider's nameservers.
 */
export const fakeDns: Dns = {
  async lookup(host) {
    const state = await read().catch(() => null);
    if (!state) return emptyLookup;
    const { domains, txt } = state;
    const entry = domains[host];
    const answer = { a: [] as string[], aaaa: [] as string[], cname: [] as string[], txt: txt?.[host] ?? [] };
    if (entry?.verified) {
      for (const record of recordsFor(host)) {
        if (record.type === 'A') answer.a.push(record.value);
        if (record.type === 'CNAME') answer.cname.push(record.value);
      }
      return answer;
    }
    const apex = apexOf(host);
    if (apex.startsWith('stray') && host === apex) {
      return { ...answer, a: ['198.51.100.7'], aaaa: ['2001:db8::7'] };
    }
    if (apex.startsWith('cloudflare')) {
      return { ...answer, a: ['104.21.48.1', '172.67.140.2'] };
    }
    return answer;
  },
  async nameservers(apex) {
    const ns: Record<string, string[]> = {
      cloudflare: ['ada.ns.cloudflare.com', 'bob.ns.cloudflare.com'],
      godaddy: ['ns01.domaincontrol.com', 'ns02.domaincontrol.com'],
      namecheap: ['dns1.registrar-servers.com', 'dns2.registrar-servers.com'],
      squarespace: ['ns-cloud-a1.googledomains.com']
    };
    const provider = Object.keys(ns).find((prefix) => apex.startsWith(prefix));
    return provider ? ns[provider] : ['ns1.fake-dns.test', 'ns2.fake-dns.test'];
  }
};

/**
 * Deployments go ready after a few seconds. Their url is a real Starpod site
 * (FAKE_SITE_URL, default whiskey.fm) so a preview has something to show.
 */
export function fakeHosting(siteUrl: string): Hosting {
  return {
    async ensureProject({ slug }) {
      const { projects } = await update((state) =>
        Object.hasOwn(state.projects, slug) ? state : { ...state, projects: { ...state.projects, [slug]: id('prj') } }
      );
      return projects[slug];
    },
    async deleteProject({ slug, projectId }, fence) {
      await fence();
      await update((state) => {
        const gone = projectId ?? (Object.hasOwn(state.projects, slug) ? state.projects[slug] : null);
        const without = <T>(entries: Record<string, T>, isGone: (entry: T) => boolean) =>
          Object.fromEntries(Object.entries(entries).filter(([, entry]) => !isGone(entry)));
        return {
          ...state,
          projects: without(state.projects, (id) => id === gone),
          deployments: without(state.deployments, (d) => d.projectId === gone),
          domains: without(state.domains, (d) => d.projectId === gone)
        };
      });
    },

    async countVisits(projectId) {
      await update((state) => ({ ...state, counting: { ...state.counting, [projectId]: true } }));
    },
    // Made-up visits, the same each time, to pages of the fixture show (tests/fixture-site).
    async visits(projectId, span) {
      if (!(await read()).counting?.[projectId]) return null;
      const scale = span.by === 'month' ? 30 : 1;
      const steps = everyStep(span, []).map((step, i) => {
        const visitors = (18 + ((i * 7) % 11) + ((i * i) % 13)) * scale;
        return { ...step, visitors, pageviews: Math.round(visitors * 1.7) };
      });
      return {
        by: span.by,
        steps,
        paths: [
          { name: '/', visitors: 210 },
          { name: '/color-bars-and-other-quiet-pictures', visitors: 64 },
          { name: '/six-hundred-turns-of-talk', visitors: 41 },
          { name: '/contact', visitors: 12 }
        ],
        referrers: [
          { name: '', visitors: 240 },
          { name: 'google.com', visitors: 58 },
          { name: 'bsky.app', visitors: 23 }
        ],
        countries: [
          { name: 'US', visitors: 190 },
          { name: 'GB', visitors: 71 },
          { name: '', visitors: 9 }
        ]
      };
    },

    async deploy(projectId, files, target, ref) {
      const deploymentId = id('dpl');
      await update((state) => ({
        ...state,
        deployments: {
          ...state.deployments,
          [deploymentId]: { projectId, target, createdAt: Date.now(), siteUrl: siteUrlOf(files), ref }
        }
      }));
      return { id: deploymentId, url: siteUrl };
    },
    async findDeployment(projectId, ref, since) {
      const found = Object.entries((await read()).deployments).find(
        ([, d]) => d.projectId === projectId && d.ref === ref && d.createdAt >= since
      );
      return found ? { id: found[0] } : null;
    },
    async productionDeployment(projectId) {
      // The latest submission: entries keep submission order, so `>=` takes
      // the later of two that share a timestamp.
      const latest = Object.entries((await read()).deployments)
        .filter(([, d]) => d.projectId === projectId && d.target === 'production')
        .reduce<[string, { createdAt: number }] | undefined>(
          (best, entry) => (!best || entry[1].createdAt >= best[1].createdAt ? entry : best),
          undefined
        );
      return latest
        ? { id: latest[0], state: Date.now() - latest[1].createdAt >= BUILD_MS ? 'ready' : 'building' }
        : null;
    },
    async takeOffline(projectId, ref) {
      const deploymentId = id('dpl');
      await update((state) => ({
        ...state,
        deployments: {
          ...state.deployments,
          [deploymentId]: { projectId, target: 'production', createdAt: Date.now(), offline: true, ref }
        }
      }));
      return { id: deploymentId };
    },
    async deploymentStatus(deploymentId) {
      const deployment = (await read()).deployments[deploymentId];
      if (!deployment) return { state: 'error', message: 'No such deployment' };
      return Date.now() - deployment.createdAt < BUILD_MS
        ? { state: 'building' }
        : { state: 'ready', url: siteUrl };
    },
    async addDomain(projectId, name, redirectTo) {
      await update((state) => {
        const held = state.domains[name];
        if (held?.projectId === projectId) return state;
        if (held) throw Object.assign(new Error(`${name} is on another project`), { statusCode: 409 });
        return { ...state, domains: { ...state.domains, [name]: { projectId, verified: false, redirectTo } } };
      });
    },
    async removeDomain(projectId, name) {
      await update((state) => {
        if (state.domains[name]?.projectId !== projectId) return state;
        const { [name]: _removed, ...domains } = state.domains;
        return { ...state, domains };
      });
    },
    async listDomains(projectId) {
      return Object.entries((await read()).domains)
        .filter(([, domain]) => domain.projectId === projectId)
        .map(([name]) => name);
    },
    async domainStatus(_projectId, name) {
      const verified = (await read()).domains[name]?.verified ?? false;
      return { verified, misconfigured: !verified, records: recordsFor(name) };
    }
  };
}
