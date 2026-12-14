// A show's custom domain, end to end: connect one it owns, keep checking
// until it is live, then move the site to it. Every state change goes
// through nextDomain and is saved with moveDomain, so the many tabs that
// poke at one domain apply each transition once.
import {
  checkRecords,
  dnsProviderOf,
  domainStatus,
  hostOf,
  type DnsProvider,
  type Issue,
  type Observed,
  type RecordCheck,
  type Status
} from '../lib/dns-check';
import { apexOf, isApex, parseDomain } from '../lib/domain-name';
import {
  addDomain,
  deleteDomain,
  dropAttach,
  finishAttach,
  deploymentsOf,
  domainsOf,
  getDomain,
  getShow,
  moveDomain,
  takeOverAttach,
  type NamedDomain
} from './db/store';
import { nextDomain } from './domain';
import type { DnsRecord, Domain, Show } from './model';
import { canGoLive } from './plan';
import { platform, SITES_DOMAIN } from './platform';
import type { DomainStatus } from './platform/types';
import { projectOf, rebuildPublished } from './publish';

/** One domain as the domain section shows it. */
export type DomainView = {
  name: string;
  /** The www twin that redirects to an apex. */
  www: string | null;
  state: Domain['state'];
  /** While waiting for DNS: what to set, each marked found or not. */
  records: RecordCheck[];
  issues: Issue[];
  provider: DnsProvider | null;
  status: Status;
};

export type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; status: number; message: string };
const fail = (status: number, message: string): Outcome<never> => ({
  ok: false,
  status,
  message
});

const wwwOf = (name: string) => (isApex(name) ? `www.${name}` : null);

/** Serves the domain, and points its www twin at it. */
async function attach(projectId: string, name: string) {
  await platform.hosting.addDomain(projectId, name);
  const www = wwwOf(name);
  if (www) await platform.hosting.addDomain(projectId, www, name);
}

async function detach(projectId: string, name: string) {
  const www = wwwOf(name);
  if (www) await platform.hosting.removeDomain(projectId, www);
  await platform.hosting.removeDomain(projectId, name);
}

/** The domain's status, with its www twin's records alongside its own. */
async function hostStatus(
  projectId: string,
  name: string
): Promise<DomainStatus> {
  const www = wwwOf(name);
  const [main, twin] = await Promise.all([
    platform.hosting.domainStatus(projectId, name),
    www ? platform.hosting.domainStatus(projectId, www) : null
  ]);
  const records: DnsRecord[] = [];
  for (const record of [...main.records, ...(twin?.records ?? [])]) {
    if (
      !records.some(
        (r) =>
          r.type === record.type &&
          r.name === record.name &&
          r.value === record.value
      )
    ) {
      records.push(record);
    }
  }
  return {
    verified: main.verified,
    misconfigured: main.misconfigured,
    records
  };
}

async function observe(name: string, records: DnsRecord[]): Promise<Observed> {
  const hosts = [...new Set(records.map((record) => hostOf(record, name)))];
  const [nameservers, ...lookups] = await Promise.all([
    platform.dns.nameservers(apexOf(name)),
    ...hosts.map((host) => platform.dns.lookup(host, ['A', 'AAAA', 'TXT']))
  ]);
  return {
    nameservers,
    hosts: Object.fromEntries(hosts.map((host, i) => [host, lookups[i]]))
  };
}

async function viewOf(
  show: Show,
  { name, domain }: NamedDomain
): Promise<DomainView> {
  const base = {
    name,
    www: wwwOf(name),
    state: domain.state,
    records: [] as RecordCheck[],
    issues: [] as Issue[],
    provider: null as DnsProvider | null
  };
  switch (domain.state) {
    case 'awaiting_dns': {
      const observed = await observe(name, domain.records);
      const { records, issues } = checkRecords(name, domain.records, observed);
      const provider = dnsProviderOf(observed.nameservers);
      return {
        ...base,
        records,
        issues,
        provider,
        status: domainStatus({
          state: 'awaiting_dns',
          records,
          issues,
          provider
        })
      };
    }
    case 'live':
      return {
        ...base,
        status: domainStatus({
          state: 'live',
          name,
          canGoLive: canGoLive(show.plan)
        })
      };
  }
}

/**
 * Moves the site to its new address. The rule: a domain connects and gets
 * checked before the show subscribes, but the site is only published to it while the plan
 * may go live; starting Standard publishes, and that publish picks the live
 * domain up through siteUrl.
 */
async function republish(showId: string) {
  const show = await getShow(showId);
  if (!show || !canGoLive(show.plan)) return;
  try {
    // Only what the owner published: a domain is never a first publish.
    await rebuildPublished(show);
  } catch (error) {
    // The domain is live either way; the hourly pass (redeployIfStale) rebuilds for it.
    console.error(`[domains] could not republish ${show.slug}`, error);
  }
}

/**
 * Asks the host how a domain is doing and applies the answer. Idempotent:
 * tabs poll it every few seconds, and only the request that moves the state
 * republishes.
 */
export async function refreshDomain(
  show: Show,
  name: string
): Promise<DomainView | null> {
  const entry = await getDomain(name);
  if (!entry || entry.showId !== show.id) return null;
  const { domain } = entry;

  // Attached again, live or not, if a stale undo took the binding away
  // (see undoAttach). Idempotent: it asks the host first.
  if (!(domain.state === 'awaiting_dns' && domain.attaching)) {
    const projectId = await projectOf(show);
    await attach(projectId, name);
    // Removed meanwhile: take the binding back. Every path ends by matching
    // the host to the row, so a reconnect this races is mended by its own
    // next refresh.
    if (!(await getDomain(name))) {
      await detach(projectId, name);
      return null;
    }
  }
  if (domain.state === 'awaiting_dns' && !domain.attaching) {
    const projectId = await projectOf(show);
    const next = nextDomain(domain, await hostStatus(projectId, name));
    const changed = JSON.stringify(next) !== JSON.stringify(domain);
    if (
      changed &&
      (await moveDomain(name, 'awaiting_dns', next)) &&
      next.state === 'live'
    ) {
      await republish(show.id);
    }
  }

  const latest = await getDomain(name);
  return latest ? viewOf((await getShow(show.id)) ?? show, latest) : null;
}

export async function listDomains(show: Show): Promise<DomainView[]> {
  const views = await Promise.all(
    (await domainsOf(show.id)).map(({ name }) => refreshDomain(show, name))
  );
  return views.filter((view) => view !== null);
}

/** Whether a lapsed plan bars the show from gaining a domain: see connectDomain. */
async function barredFromNewDomains(show: Show): Promise<boolean> {
  // A site that stays up after its plan ended keeps its addresses, but
  // gains no new one until the plan may go live again. A production build
  // counts before it's recorded as published: it serves once it's ready.
  if (canGoLive(show.plan)) return false;
  return Boolean(
    show.published ||
      (await deploymentsOf(show.id)).some((d) => d.target === 'production' && d.state !== 'error')
  );
}

export async function connectDomain(
  show: Show,
  input: string
): Promise<Outcome<DomainView>> {
  const parsed = parseDomain(input, SITES_DOMAIN);
  if (!parsed.ok) return fail(400, parsed.problem);
  const { name } = parsed.domain;
  const existing = await getDomain(name);
  if (existing?.showId === show.id) {
    // An attempt that stopped before it finished attaching: take it over.
    const { domain } = existing;
    if (domain.state === 'awaiting_dns' && domain.attaching) {
      // Resuming adds an address: the plan rule applies as to a new one.
      const fresh = await getShow(show.id);
      if (!fresh || (await barredFromNewDomains(fresh))) {
        return fail(402, 'Renew Standard to connect a domain to your site.');
      }
      const claim = crypto.randomUUID();
      if (await takeOverAttach(name, domain.attaching, claim)) return attachClaimed(fresh, name, claim);
    }
    const view = await refreshDomain(show, name);
    return view ? { ok: true, value: view } : fail(404, 'Not found');
  }
  if (existing) {
    return fail(409, `${name} is already connected to another Starpod show.`);
  }
  if (await barredFromNewDomains(show)) {
    return fail(402, 'Renew Standard to connect a domain to your site.');
  }
  const [current] = await domainsOf(show.id);
  if (current) {
    return fail(
      409,
      `Your show already uses ${current.name}. Remove it first to use another domain.`
    );
  }

  // Recorded, with this attempt's claim, before the host hears of it: any
  // address attached is one Studio can list and remove, and two tabs
  // connecting at once can't both pass the one-domain check above.
  const claim = crypto.randomUUID();
  if (!(await addDomain(show.id, name, { state: 'awaiting_dns', records: [], attaching: claim }))) {
    return fail(409, 'That domain, or another for your show, was just connected. Reload to see it.');
  }
  // The plan again, now the name is held: a revocation may have landed.
  const fresh = await getShow(show.id);
  if (!fresh || (await barredFromNewDomains(fresh))) {
    await dropAttach(name, claim);
    return fail(402, 'Renew Standard to connect a domain to your site.');
  }
  return attachClaimed(fresh, name, claim);
}

/**
 * Takes back an attachment this attempt made, unless a newer connection holds
 * the name. The host has no identity for a binding, so a newer connection
 * made in the moment between that check and the detach can lose its binding:
 * its next refresh attaches it again. A failed detach leaves the row, for a
 * retry or Remove to finish.
 */
async function undoAttach(projectId: string, name: string, claim: string) {
  const row = await getDomain(name);
  if (row && !(row.domain.state === 'awaiting_dns' && row.domain.attaching === claim)) return;
  try {
    await detach(projectId, name);
  } catch (error) {
    console.error(`[domains] could not detach ${name}; a retry or Remove finishes it`, error);
    return;
  }
  if (row) await dropAttach(name, claim);
}

/**
 * Attaches a claimed domain to the host and records its DNS records. Each
 * step that touches the row holds the claim, so a removal, or a newer
 * attempt that took the claim over, always wins: this attempt then undoes
 * its attachment only if the domain is gone.
 */
async function attachClaimed(show: Show, name: string, claim: string): Promise<Outcome<DomainView>> {
  const projectId = await projectOf(show);
  let records: DnsRecord[];
  try {
    await attach(projectId, name);
    records = (await hostStatus(projectId, name)).records;
  } catch (error) {
    await undoAttach(projectId, name, claim);
    throw error;
  }
  if (!(await finishAttach(name, claim, records))) {
    await undoAttach(projectId, name, claim);
    return fail(409, `${name} was removed or reconnected while it was connecting.`);
  }
  const view = await refreshDomain(show, name);
  return view
    ? { ok: true, value: view }
    : fail(500, 'The domain vanished as it was added.');
}

export async function removeDomain(
  show: Show,
  name: string
): Promise<Outcome<null>> {
  const entry = await getDomain(name);
  if (!entry || entry.showId !== show.id)
    return fail(404, 'Your show has no such domain.');
  if (show.projectId) await detach(show.projectId, name);
  await deleteDomain(name);
  // The site moves back to its free address.
  if (entry.domain.state === 'live' && show.published && canGoLive(show.plan)) {
    try {
      await rebuildPublished(show);
    } catch (error) {
      // The hourly pass (redeployIfStale) rebuilds for the free address.
      console.error(`[domains] could not republish ${show.slug}`, error);
    }
  }
  return { ok: true, value: null };
}
