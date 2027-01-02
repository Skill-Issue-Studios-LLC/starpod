import { Vercel } from '@vercel/sdk';
import * as v from 'valibot';

import { CONTACT } from '../../lib/product';
import { everyStep, type Share, type Span } from '../../lib/visits';
import type { DnsRecord } from '../model';
import type { Hosting } from './types';

const VisitStep = v.object({ timestamp: v.string(), visitors: v.number(), pageviews: v.number() });
const Dimension = v.nullish(v.string());
const VisitShare = v.object({ visitors: v.number(), requestPath: Dimension, referrerHostname: Dimension, country: Dimension });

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

/** How far Vercel's clock may be behind ours. */
const CLOCK_SKEW_MS = 60_000;

const projectName = (slug: string) => `starpod-${slug}`;

/**
 * The deployment meta key a build's Studio reference goes under. Every
 * deployment Studio sends has one. Their `name` doesn't tell them apart:
 * Vercel puts the project's in its place.
 */
const STUDIO_REF = 'studioRef';

export function vercelHosting(
  vercel: Vercel,
  teamId: string | undefined,
  sitesDomain: string,
  token: string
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

  /**
   * The ID of the show's project, by its name or ID, if there is one. Throws
   * if it can't be the show's: Studio makes a show's project after the show,
   * and deploys uploaded files to it, never a repository.
   */
  async function findProject(idOrName: string, showCreatedAt: Date): Promise<string | null> {
    let project;
    try {
      project = await vercel.projects.getProject({ idOrName, teamId }, { timeoutMs: 10_000 });
    } catch (error) {
      if (status(error) !== 404) {
        throw error;
      }
      return null;
    }
    if (project.link || (project.createdAt ?? 0) < showCreatedAt.getTime() - CLOCK_SKEW_MS) {
      throw new Error(`Project ${project.name} is linked to a repository or older than the show, so it is not the show's`);
    }
    return project.id;
  }

  /**
   * The show's project by its name, for a show with no recorded ID, and
   * whether anything was deployed to it. Setup stopped before it saved the
   * ID, or the name is all they share: whose deployment is newest tells which.
   */
  async function findUnrecorded(slug: string, showCreatedAt: Date): Promise<{ id: string; deployed: boolean } | null> {
    const id = await findProject(projectName(slug), showCreatedAt);
    if (!id) return null;
    const { deployments } = await vercel.deployments.getDeployments({ projectId: id, teamId, limit: 1 }, { timeoutMs: 10_000 });
    if (deployments.length > 0 && !deployments[0].meta?.[STUDIO_REF]) {
      throw new Error(`Project ${projectName(slug)} was found by its name, and its newest deployment is not marked as Studio's, so it may not be the show's`);
    }
    return { id, deployed: deployments.length > 0 };
  }

  /**
   * The project's production visits by one dimension, or null if counting
   * was never turned on. The SDK has no method for this either.
   */
  async function visitsBy<Row extends v.GenericSchema>(
    projectId: string,
    { since, until }: Span,
    by: string,
    limit: number,
    row: Row
  ): Promise<v.InferOutput<Row>[] | null> {
    const query = new URLSearchParams({
      projectId,
      ...(teamId && { teamId }),
      since: since.toISOString(),
      until: until.toISOString(),
      by,
      limit: String(limit)
    });
    const response = await fetch(`https://api.vercel.com/v1/query/web-analytics/visits/aggregate?${query}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10_000)
    });
    if (response.ok) return v.parse(v.object({ data: v.array(row) }), await response.json()).data;
    const { error } = (await response.json().catch(() => ({}))) as { error?: { code?: string } };
    if (error?.code === 'web_analytics_not_enabled') return null;
    throw new Error(`Vercel answered ${response.status} (${error?.code}) to reading visits by ${by} for ${projectId}`);
  }

  return {
    // Also finishes a project an earlier call created but did not set up:
    // the show has no projectId until this returns, so it is called again.
    async ensureProject({ slug, createdAt }, mayDeploy) {
      const name = projectName(slug);
      // ssoProtection: null keeps preview deployments public, so the
      // dashboard can show them in an iframe.
      const found = await findUnrecorded(slug, createdAt);
      const projectId =
        found?.id ??
        (
          await vercel.projects.createProject({
            teamId,
            requestBody: { name, framework: 'astro', ssoProtection: null }
          }, { timeoutMs: 30_000 })
        ).id;
      // Vercel builds a new project's first deployment for production whatever
      // target it is given. A placeholder takes that slot, so the show's first
      // build is a real preview and every address serves only this until it
      // goes live. A project with any deployment already has its first one.
      if (!found?.deployed) {
        if (!(await mayDeploy())) throw new Error(`Setting up ${name} was taken over`);
        await vercel.deployments.createDeployment({
          teamId,
          requestBody: {
            name: 'starpod-site',
            project: projectId,
            meta: { [STUDIO_REF]: 'placeholder' },
            target: 'production',
            files: [{ file: 'public/index.html', data: NOT_LIVE_YET }],
            projectSettings: STATIC_PAGE
          }
        }, { timeoutMs: 30_000 });
      }
      await addDomain(projectId, `${slug}.${sitesDomain}`);
      return projectId;
    },

    async deleteProject({ slug, projectId, createdAt }, fence) {
      const id = projectId ? await findProject(projectId, createdAt) : (await findUnrecorded(slug, createdAt))?.id;
      if (!id) return;
      await fence();
      try {
        await vercel.projects.deleteProject({ idOrName: id, teamId }, { timeoutMs: 30_000 });
      } catch (error) {
        if (status(error) !== 404) {
          throw error;
        }
      }
    },

    // The SDK has no method for this. The call is the one Vercel's CLI makes
    // for `vercel project web-analytics enable`.
    async countVisits(projectId) {
      const query = new URLSearchParams({ projectId, ...(teamId && { teamId }) });
      const response = await fetch(`https://api.vercel.com/web/insights/toggle?${query}`, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ value: true }),
        signal: AbortSignal.timeout(10_000)
      });
      if (!response.ok) throw new Error(`Vercel answered ${response.status} to turning on Web Analytics for ${projectId}`);
    },

    async visits(projectId, span) {
      const shares = async (by: 'requestPath' | 'referrerHostname' | 'country', limit: number): Promise<Share[] | null> => {
        const rows = await visitsBy(projectId, span, by, limit, VisitShare);
        // Vercel adds up what is past the limit in a row called Others.
        return rows && rows.map((row) => ({ name: row[by] ?? '', visitors: row.visitors })).filter(({ name }) => name !== 'Others');
      };
      const [steps, paths, referrers, countries] = await Promise.all([
        // Past any span's steps. Left out it is 10, and Vercel doesn't say that days are exempt.
        visitsBy(projectId, span, span.by, 100, VisitStep),
        // As many as it gives, to find the episodes among them.
        shares('requestPath', 100),
        shares('referrerHostname', 5),
        shares('country', 5)
      ]);
      if (!steps || !paths || !referrers || !countries) return null;
      const counted = steps.map(({ timestamp, visitors, pageviews }) => ({ start: timestamp, visitors, pageviews }));
      return { by: span.by, steps: everyStep(span, counted), paths, referrers, countries };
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
        // must not hold the hourly pass. Well inside the submit lock's
        // two-minute lease, renewed right before, so that a rebuild still
        // going out can't land after a Publish that took the lock over.
      }, { timeoutMs: 100_000 });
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
      const project = await vercel.projects.getProject({ idOrName: projectId, teamId }, { timeoutMs: 10_000 });
      const production = project.targets?.production;
      if (!production) return null;
      const { readyState } = production;
      const state = readyState === 'READY' ? 'ready' : readyState === 'ERROR' || readyState === 'CANCELED' ? 'failed' : 'building';
      return { id: production.id, state };
    },

    async takeOffline(projectId, ref) {
      const deployment = await vercel.deployments.createDeployment({
        teamId,
        requestBody: {
          name: 'starpod-site',
          project: projectId,
          meta: { [STUDIO_REF]: ref },
          target: 'production',
          files: [{ file: 'public/index.html', data: OFFLINE }],
          projectSettings: STATIC_PAGE
        }
      }, { timeoutMs: 30_000 });
      return { id: deployment.id };
    },

    async deploymentStatus(id) {
      // Bounded: the feed cron settles every building deployment before it reads any feed.
      let deployment;
      try {
        deployment = await vercel.deployments.getDeployment({ idOrUrl: id, teamId }, { timeoutMs: 10_000 });
      } catch (error) {
        if (status(error) !== 404 && status(error) !== 410) {
          throw error;
        }
        return null;
      }
      // Vercel can still answer for a deleted build, in the state it was in.
      if ('deletedAt' in deployment && deployment.deletedAt) return null;
      switch (deployment.readyState) {
        case 'READY':
          return { state: 'ready', url: urlOf(deployment) };
        case 'ERROR':
        case 'CANCELED':
          // Vercel's words are about our build, not the show: they are for us.
          console.error(
            `[hosting] deployment ${id} is ${deployment.readyState}:`,
            ('errorMessage' in deployment && deployment.errorMessage) || 'no message'
          );
          return {
            state: 'error',
            message: `Your site could not be built. Try again, and write to ${CONTACT} if it keeps failing.`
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
