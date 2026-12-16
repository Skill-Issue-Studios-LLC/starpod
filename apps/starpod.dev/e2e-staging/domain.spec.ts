import { expect, test } from '@playwright/test';

import { cleanUp } from './cleanup';
import { staging } from './env';
import {
  BUILD_MS,
  createShow,
  fetchSite,
  readyDeployment,
  seedPublishedShow,
  tag,
  teamId,
  vercel
} from './helpers';

// (e) Connects a subdomain of STAGING_DOMAIN (on Vercel DNS in the staging
// team), creates the record the host asks for through Vercel's DNS API, and
// watches the domain section reach Connected; the production redeploy that
// follows is built for the new address.
//
// The show is seeded subscribed and published (a domain moves a published
// site, and only on Standard); the go-live spec covers paying and publishing.
test.afterAll(() => cleanUp({ prefix: tag('domain') }));

test('connects a staging subdomain and redeploys production to it', async ({ page }) => {
  test.setTimeout(2 * BUILD_MS + 10 * 60_000);
  const { slug, projectName } = await createShow(page, 'domain');
  await seedPublishedShow(slug, `sub_seeded_${tag('domain')}`);
  await page.reload();

  const apex = staging.env('STAGING_DOMAIN');
  const label = tag('domain');
  const name = `${label}.${apex}`;
  const connectedAt = Date.now();
  await page.getByLabel('Your domain').fill(name);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  const status = page.getByTestId('domain-status');
  await expect(status).toBeVisible({ timeout: 60_000 });

  // The record Vercel recommends for this subdomain, made where its DNS lives.
  const client = vercel();
  const config = await client.domains.getDomainConfig({ domain: name, projectIdOrName: projectName, teamId: teamId() });
  const [cname] = [...config.recommendedCNAME].sort((a, b) => a.rank - b.rank);
  expect(cname?.value, 'Vercel recommends a CNAME').toBeTruthy();
  const record = await client.dns.createRecord({
    domain: apex,
    teamId: teamId(),
    requestBody: { name: label, type: 'CNAME', value: cname!.value.replace(/\.$/, ''), ttl: 60 }
  });

  await expect(status).toHaveText('Connected — HTTPS is on', { timeout: 10 * 60_000 });

  // Going live redeployed production, built with the domain as its address.
  const { url } = await readyDeployment(projectName, 'production', connectedAt);
  const built = await fetchSite(url);
  expect(built.html).toContain(`https://${name}`);
  // Served from the domain itself: a redirect to the deployment URL would
  // show the same page without the domain working.
  const servedHome = async () => {
    const response = await fetch(`https://${name}`).catch(() => null);
    if (response?.status !== 200 || new URL(response.url).origin !== `https://${name}`) return false;
    // A body cut off mid-read is one more try, not a failed poll.
    return (await response.text().catch(() => '')).includes(`https://${name}`);
  };
  await expect
    .poll(servedHome, {
      timeout: 5 * 60_000,
      intervals: [10_000]
    })
    .toBe(true);

  // The record goes before Studio lets the name go: removed while the show
  // still claims it, nothing can claim the name and inherit its routing.
  // Vercel may answer an accepted create with no uid: found by its name then,
  // paging back through the zone (`until` = the page's `next`).
  let recordId = record.uid;
  let until: string | undefined;
  while (!recordId) {
    const page = await client.dns.getRecords({ domain: apex, teamId: teamId(), limit: '100', until });
    if (typeof page !== 'object') break;
    recordId = page.records.find((r) => r.name === label && r.type === 'CNAME')?.id;
    const next = 'pagination' in page ? page.pagination.next : null;
    if (next === null) break;
    until = String(next);
  }
  expect(recordId, 'the record made for the domain is found').toBeTruthy();
  await client.dns.removeRecord({ domain: apex, recordId: recordId!, teamId: teamId() });

  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await page.getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(page.getByRole('heading', { name: 'Connect a domain you own' })).toBeVisible();
});
