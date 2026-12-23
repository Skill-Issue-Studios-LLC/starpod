import { Vercel } from '@vercel/sdk';

import type { DnsRecord } from '../model';
import type { HostBuild, Hosting } from './types';

const status = (error: unknown) => (error as { statusCode?: number }).statusCode;

// Both deployment responses are unions, and only some members declare url.
const urlOf = (deployment: object) =>
  'url' in deployment && typeof deployment.url === 'string' ? `https://${deployment.url}` : '';

const NOT_LIVE_YET = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Not live yet</title>
<p>This podcast's site is not live yet.</p>
</html>
`;

const OFFLINE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="robots" content="noindex">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Offline</title>
<p>This podcast's site is offline.</p>
</html>
`;

/**
 * Serves `public/` as it is. Each setting is spelled out: one left out
 * falls back to the project's Astro preset, whose `astro build` fails
 * with nothing installed.
 */
const STATIC_PAGE = {
  framework: null,
  installCommand: 'true',
  buildCommand: 'true',
  outputDirectory: 'public'
};

/**
 * The site's own build. Vercel keeps a deployment's settings for the next
 * one, so each field the static pages set is reset here to the preset's
 * own (null): otherwise a Publish after the placeholder or the offline
 * page would skip the Astro build and serve `public/`.
 */
const ASTRO_SITE = {
  framework: 'astro' as const,
  installCommand: null,
  buildCommand: null,
  outputDirectory: null
};

/**
 * Every domain call gives up well inside the domain lock's two-minute
 * lease. The lock renews its lease right before each write (fence), so a
 * holder's write lands at Vercel while it still holds the lock, never
 * after a successor took over.
 */
const DOMAIN_CALL = { timeoutMs: 20_000 };

const stateOf = (readyState: string) =>
  readyState === 'READY' ? 'ready' : readyState === 'ERROR' || readyState === 'CANCELED' ? 'failed' : 'building';

/** How far Vercel's clock may be behind ours. */
const CLOCK_SKEW_MS = 60_000;

const projectName = (slug: string) => `starpod-${slug}`;

/** Vercel drops a rollback or promotion unfinished after three minutes, though it may read as pending from then on. */
const MOVE_MS = 10 * 60_000;

/** The deployment meta key a build's Studio reference goes under. */
const STUDIO_REF = 'studioRef';

export function vercelHosting(
  vercel: Vercel,
  teamId: string | undefined,
  sitesDomain: string
): Hosting {
  async function addDomain(projectId: string, name: string, redirectTo?: string) {
    try {
      await vercel.projects.getProjectDomain({ idOrName: projectId, domain: name, teamId }, DOMAIN_CALL);
      return;
    } catch (error) {
      if (status(error) !== 404) {
        throw error;
      }
    }
    await vercel.projects.addProjectDomain({
      idOrName: projectId,
      teamId,
      requestBody: redirectTo ? { name, redirect: redirectTo, redirectStatusCode: 308 } : { name }
    }, DOMAIN_CALL);
  }

  async function findProject(name: string): Promise<string | null> {
    try {
      return (await vercel.projects.getProject({ idOrName: name, teamId })).id;
    } catch (error) {
      if (status(error) !== 404) {
        throw error;
      }
      return null;
    }
  }

  return {
    // Also finishes a project an earlier call created but did not set up:
    // the show has no projectId until this returns, so it is called again.
    async ensureProject(slug, mayDeploy) {
      const name = projectName(slug);
      // ssoProtection: null keeps preview deployments public, so the
      // dashboard can show them in an iframe.
      const projectId =
        (await findProject(name)) ??
        (
          await vercel.projects.createProject({
            teamId,
            requestBody: { name, framework: 'astro', ssoProtection: null }
          })
        ).id;
      // Vercel builds a new project's first deployment for production whatever
      // target it is given. A placeholder takes that slot, so the show's first
      // build is a real preview and every address serves only this until it
      // goes live. A project with any deployment already has its first one.
      const { deployments } = await vercel.deployments.getDeployments({ projectId, teamId, limit: 1 });
      if (deployments.length === 0) {
        if (!(await mayDeploy())) throw new Error(`Setting up ${name} was taken over`);
        await vercel.deployments.createDeployment({
          teamId,
          requestBody: {
            name: 'starpod-site',
            project: projectId,
            target: 'production',
            files: [{ file: 'public/index.html', data: NOT_LIVE_YET }],
            projectSettings: STATIC_PAGE
          }
        }, { timeoutMs: 30_000 });
      }
      await addDomain(projectId, `${slug}.${sitesDomain}`);
      return projectId;
    },

    async deleteProject({ slug, projectId, createdAt }) {
      let project;
      try {
        project = await vercel.projects.getProject({ idOrName: projectId ?? projectName(slug), teamId }, { timeoutMs: 10_000 });
      } catch (error) {
        if (status(error) === 404) return;
        throw error;
      }
      // Studio's projects are deployed from uploaded files, never from a repository.
      if (project.link) throw new Error(`Project ${project.name} is linked to a repository, so it is not a show's`);
      // Known by its name alone, it is the show's only if it came after the show.
      if (!projectId && (project.createdAt ?? 0) < createdAt.getTime() - CLOCK_SKEW_MS) {
        throw new Error(`Project ${project.name} is older than the show, so it is not the show's`);
      }
      try {
        await vercel.projects.deleteProject({ idOrName: project.id, teamId }, { timeoutMs: 30_000 });
      } catch (error) {
        if (status(error) !== 404) {
          throw error;
        }
      }
    },

    async deploy(projectId, files, target, ref) {
      const deployment = await vercel.deployments.createDeployment({
        teamId,
        requestBody: {
          name: 'starpod-site',
          project: projectId,
          ...(ref ? { meta: { [STUDIO_REF]: ref } } : {}),
          // Vercel has no 'preview' target: leaving it out makes a preview, while any
          // other value (even 'preview') builds for production.
          ...(target === 'production' ? { target: 'production' } : {}),
          files: files.map(({ file, data }) => ({
            file,
            data: Buffer.from(data).toString('base64'),
            encoding: 'base64'
          })),
          projectSettings: ASTRO_SITE
        }
        // Time to upload the whole site, and no longer: a stalled upload
        // must not hold the hourly pass.
      }, { timeoutMs: 120_000 });
      return { id: deployment.id, url: urlOf(deployment) };
    },

    async findDeployment(projectId, ref, since) {
      // Vercel lists a deployment as soon as it accepts it, newest first,
      // paging back in time (`until`) to `since`.
      let until: number | undefined;
      do {
        const page = await vercel.deployments.getDeployments(
          { projectId, teamId, since, until, limit: 100 },
          { timeoutMs: 10_000 }
        );
        const found = page.deployments.find((d) => d.meta?.[STUDIO_REF] === ref);
        if (found) return { id: found.uid };
        const next = page.pagination?.next;
        until = typeof next === 'number' && next > since ? next : undefined;
      } while (until !== undefined);
      return null;
    },

    async productionDeployment(projectId) {
      // Bounded: billing's sync and the takedown's lock wait on it.
      const project = await vercel.projects.getProject(
        { idOrName: projectId, teamId, rollbackInfo: true },
        { timeoutMs: 10_000 }
      );
      const production = project.targets?.production;
      if (!production) return null;
      const move = project.lastAliasRequest;
      const moving =
        (move?.jobStatus === 'pending' || move?.jobStatus === 'in-progress') && Date.now() - move.requestedAt < MOVE_MS;
      return { id: production.id, state: moving ? 'building' : stateOf(production.readyState) };
    },

    async listDeployments(projectId) {
      const builds: HostBuild[] = [];
      let until: number | undefined;
      do {
        const page = await vercel.deployments.getDeployments(
          { projectId, teamId, until, limit: 100 },
          { timeoutMs: 10_000 }
        );
        for (const d of page.deployments) {
          if (d.readyState === 'DELETED') continue;
          builds.push({
            id: d.uid,
            target: d.target === 'production' ? 'production' : 'preview',
            state: stateOf(d.readyState),
            createdAt: d.createdAt,
            readyAt: d.ready,
            ref: d.meta?.[STUDIO_REF]
          });
        }
        const next = page.pagination?.next;
        until = typeof next === 'number' ? next : undefined;
      } while (until !== undefined);
      return builds;
    },

    async deleteDeployment(id) {
      try {
        await vercel.deployments.deleteDeployment({ id, teamId }, { timeoutMs: 10_000 });
      } catch (error) {
        if (status(error) !== 404) {
          throw error;
        }
      }
    },

    async takeOffline(projectId) {
      const deployment = await vercel.deployments.createDeployment({
        teamId,
        requestBody: {
          name: 'starpod-site',
          project: projectId,
          target: 'production',
          files: [{ file: 'public/index.html', data: OFFLINE }],
          projectSettings: STATIC_PAGE
        }
      }, { timeoutMs: 30_000 });
      return { id: deployment.id };
    },

    async deploymentStatus(id) {
      // Bounded: the feed cron settles every building deployment before it reads any feed.
      const deployment = await vercel.deployments.getDeployment({ idOrUrl: id, teamId }, { timeoutMs: 10_000 });
      switch (deployment.readyState) {
        case 'READY':
          return { state: 'ready', url: urlOf(deployment) };
        case 'ERROR':
        case 'CANCELED':
          return {
            state: 'error',
            message:
              ('errorMessage' in deployment && deployment.errorMessage) ||
              `Deployment ${deployment.readyState.toLowerCase()}`
          };
        default:
          return { state: 'building' };
      }
    },

    addDomain,

    async removeDomain(projectId, name) {
      try {
        await vercel.projects.removeProjectDomain({ idOrName: projectId, domain: name, teamId }, DOMAIN_CALL);
      } catch (error) {
        if (status(error) !== 404) {
          throw error;
        }
      }
    },

    async listDomains(projectId) {
      const names: string[] = [];
      let until: number | undefined;
      do {
        const page = await vercel.projects.getProjectDomains({ idOrName: projectId, teamId, limit: 100, until }, DOMAIN_CALL);
        names.push(...page.domains.map((domain) => domain.name));
        const next = page.pagination?.next;
        until = typeof next === 'number' ? next : undefined;
      } while (until !== undefined);
      return names;
    },

    async domainStatus(projectId, name) {
      const [domain, config] = await Promise.all([
        vercel.projects.getProjectDomain({ idOrName: projectId, domain: name, teamId }, DOMAIN_CALL),
        vercel.domains.getDomainConfig({ domain: name, projectIdOrName: projectId, teamId }, DOMAIN_CALL)
      ]);
      const apex = domain.name === domain.apexName;
      const label = apex ? '@' : name.slice(0, -(domain.apexName.length + 1));
      const preferred = <T extends { rank: number }>(options: T[]) =>
        [...options].sort((a, b) => a.rank - b.rank)[0];
      const records: DnsRecord[] = [];
      if (apex) {
        const ipv4 = preferred(config.recommendedIPv4)?.value[0];
        if (ipv4) records.push({ type: 'A', name: '@', value: ipv4 });
      } else {
        const cname = preferred(config.recommendedCNAME)?.value;
        if (cname) records.push({ type: 'CNAME', name: label, value: cname });
      }
      // Vercel checks a domain's TXT challenge only when asked to; until it
      // passes (Vercel answers 400), the record stays on the list.
      let verified = domain.verified;
      if (!verified) {
        try {
          verified = (await vercel.projects.verifyProjectDomain({ idOrName: projectId, domain: name, teamId }, DOMAIN_CALL)).verified;
        } catch (error) {
          if (status(error) !== 400) {
            throw error;
          }
        }
      }
      // A domain used by another Vercel account also needs a TXT record.
      if (!verified) {
        for (const challenge of domain.verification ?? []) {
          if (challenge.type === 'TXT') {
            records.push({ type: 'TXT', name: challenge.domain, value: challenge.value });
          }
        }
      }
      return { verified, misconfigured: config.misconfigured, records };
    }
  };
}
