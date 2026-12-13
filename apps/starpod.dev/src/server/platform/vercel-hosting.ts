import { Vercel } from '@vercel/sdk';

import type { DnsRecord } from '../model';
import type { Hosting } from './types';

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

export function vercelHosting(
  vercel: Vercel,
  teamId: string | undefined,
  sitesDomain: string
): Hosting {
  return {
    async ensureProject(slug) {
      const name = `starpod-${slug}`;
      try {
        return (await vercel.projects.getProject({ idOrName: name, teamId })).id;
      } catch (error) {
        if (status(error) !== 404) {
          throw error;
        }
      }
      // ssoProtection: null keeps preview deployments public, so the
      // dashboard can show them in an iframe.
      const project = await vercel.projects.createProject({
        teamId,
        requestBody: { name, framework: 'astro', ssoProtection: null }
      });
      // Vercel builds a new project's first deployment for production whatever
      // target it is given. A placeholder takes that slot, so the show's first
      // build is a real preview and every address serves only this until it goes live.
      await vercel.deployments.createDeployment({
        teamId,
        requestBody: {
          name: 'starpod-site',
          project: project.id,
          target: 'production',
          files: [{ file: 'index.html', data: NOT_LIVE_YET }],
          projectSettings: { framework: null }
        }
      });
      await vercel.projects.addProjectDomain({
        idOrName: project.id,
        teamId,
        requestBody: { name: `${slug}.${sitesDomain}` }
      });
      return project.id;
    },

    async deploy(projectId, files, target) {
      const deployment = await vercel.deployments.createDeployment({
        teamId,
        requestBody: {
          name: 'starpod-site',
          project: projectId,
          // Vercel has no 'preview' target: leaving it out makes a preview, while any
          // other value (even 'preview') builds for production.
          ...(target === 'production' ? { target: 'production' } : {}),
          files: files.map(({ file, data }) => ({
            file,
            data: Buffer.from(data).toString('base64'),
            encoding: 'base64'
          })),
          projectSettings: { framework: 'astro' }
        }
      });
      return { id: deployment.id, url: urlOf(deployment) };
    },

    async deploymentStatus(id) {
      const deployment = await vercel.deployments.getDeployment({ idOrUrl: id, teamId });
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

    async addDomain(projectId, name, redirectTo) {
      try {
        await vercel.projects.getProjectDomain({ idOrName: projectId, domain: name, teamId });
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
      });
    },

    async removeDomain(projectId, name) {
      try {
        await vercel.projects.removeProjectDomain({ idOrName: projectId, domain: name, teamId });
      } catch (error) {
        if (status(error) !== 404) {
          throw error;
        }
      }
    },

    async domainStatus(projectId, name) {
      const [domain, config] = await Promise.all([
        vercel.projects.getProjectDomain({ idOrName: projectId, domain: name, teamId }),
        vercel.domains.getDomainConfig({ domain: name, projectIdOrName: projectId, teamId })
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
      // A domain used by another Vercel account also needs a TXT record.
      for (const challenge of domain.verification ?? []) {
        if (challenge.type === 'TXT') {
          records.push({ type: 'TXT', name: challenge.domain, value: challenge.value });
        }
      }
      return { verified: domain.verified, misconfigured: config.misconfigured, records };
    }
  };
}
