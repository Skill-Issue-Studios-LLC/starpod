import type { DnsRecord, Target } from '../../model';
import type { Hosting } from '../types';
import { readJson, updateJson } from './files';

const FILE = '.data/fake-hosting.json';
const BUILD_MS = 4000;

type State = {
  projects: Record<string, string>;
  deployments: Record<string, { projectId: string; target: Target; createdAt: number }>;
  domains: Record<string, { projectId: string; verified: boolean }>;
};
const empty: State = { projects: {}, deployments: {}, domains: {} };
const read = () => readJson(FILE, empty);
const update = (change: (state: State) => State) => updateJson(FILE, empty, change);

const id = (prefix: string) => `${prefix}_${crypto.randomUUID().slice(0, 8)}`;

// Two labels is an apex here; the real host asks Vercel instead.
const recordsFor = (name: string): DnsRecord[] =>
  name.split('.').length === 2
    ? [{ type: 'A', name: '@', value: '76.76.21.21' }]
    : [{ type: 'CNAME', name: name.split('.')[0], value: 'cname.vercel-dns.com' }];

/** Flips a domain to verified: what setting the DNS records does for real. */
export function verifyFakeDomain(name: string): boolean {
  if (!read().domains[name]) return false;
  update((state) => ({
    ...state,
    domains: { ...state.domains, [name]: { ...state.domains[name], verified: true } }
  }));
  return true;
}

/**
 * Deployments go ready after a few seconds. Their url is a real Starpod site
 * (FAKE_SITE_URL, default whiskey.fm) so a preview has something to show.
 */
export function fakeHosting(siteUrl: string): Hosting {
  return {
    async ensureProject(slug) {
      const existing = read().projects[slug];
      if (existing) return existing;
      const projectId = id('prj');
      update((state) => ({ ...state, projects: { ...state.projects, [slug]: projectId } }));
      return projectId;
    },
    async deploy(projectId, _files, target) {
      const deploymentId = id('dpl');
      update((state) => ({
        ...state,
        deployments: {
          ...state.deployments,
          [deploymentId]: { projectId, target, createdAt: Date.now() }
        }
      }));
      return { id: deploymentId, url: siteUrl };
    },
    async deploymentStatus(deploymentId) {
      const deployment = read().deployments[deploymentId];
      if (!deployment) return { state: 'error', message: 'No such deployment' };
      return Date.now() - deployment.createdAt < BUILD_MS
        ? { state: 'building' }
        : { state: 'ready', url: siteUrl };
    },
    async addDomain(projectId, name) {
      if (read().domains[name]) return;
      update((state) => ({
        ...state,
        domains: { ...state.domains, [name]: { projectId, verified: false } }
      }));
    },
    async removeDomain(_projectId, name) {
      update((state) => {
        const { [name]: _removed, ...domains } = state.domains;
        return { ...state, domains };
      });
    },
    async domainStatus(_projectId, name) {
      const verified = read().domains[name]?.verified ?? false;
      return { verified, misconfigured: !verified, records: recordsFor(name) };
    }
  };
}
