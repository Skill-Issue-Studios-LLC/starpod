// A show's custom domain, end to end: connect one it owns, buy one, keep
// checking until it is live, then move the site to it. Every state change
// goes through nextDomain and is saved with moveDomain, so the many tabs and
// webhooks that poke at one domain apply each transition once.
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
import { apexOf, isApex, parseDomain, searchNames } from '../lib/domain-name';
import {
  deleteDomain,
  domainsOf,
  getDomain,
  getShow,
  moveDomain,
  saveDomain,
  saveShow,
  type NamedDomain
} from './db/store';
import { domainCheckout, nextDomain, ownDomain } from './domain';
import type { DnsRecord, Domain, Show } from './model';
import { canGoLive } from './plan';
import { platform, SITES_DOMAIN } from './platform';
import type { Contact, DomainQuote, DomainStatus } from './platform/types';
import { deploy } from './publish';

/** One domain as the domain section shows it. */
export type DomainView = {
  name: string;
  /** The www twin that redirects to an apex. */
  www: string | null;
  source: Domain['source'];
  state: Domain['state'];
  /** While waiting for DNS: what to set, each marked found or not. */
  records: RecordCheck[];
  issues: Issue[];
  provider: DnsProvider | null;
  status: Status;
  /** Whether the customer may remove it here. */
  removable: boolean;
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

/** A purchase that never completed: it gives way to the next attempt. */
const isStale = (domain: Domain) =>
  domain.source === 'purchase' &&
  (domain.state === 'checkout' || domain.state === 'failed');

async function projectOf(show: Show): Promise<string> {
  if (show.projectId) return show.projectId;
  const projectId = await platform.hosting.ensureProject(show.slug);
  // Re-read so a draft saved meanwhile is not overwritten.
  const fresh = (await getShow(show.id)) ?? show;
  await saveShow({ ...fresh, projectId });
  return projectId;
}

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
    source: domain.source,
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
          source: 'own',
          state: 'awaiting_dns',
          records,
          issues,
          provider
        }),
        removable: true
      };
    }
    case 'live':
      return {
        ...base,
        status: domainStatus({
          source: domain.source,
          state: 'live',
          name,
          canGoLive: canGoLive(show.plan),
          renewsAt: domain.source === 'purchase' ? domain.renewsAt : undefined
        }),
        removable: domain.source === 'own'
      };
    case 'checkout':
      return {
        ...base,
        status: domainStatus({ source: 'purchase', state: 'checkout' }),
        removable: true
      };
    case 'registering':
      return {
        ...base,
        status: domainStatus({ source: 'purchase', state: 'registering' }),
        removable: false
      };
    case 'failed':
      return {
        ...base,
        status: domainStatus({
          source: 'purchase',
          state: 'failed',
          reason: domain.reason
        }),
        removable: true
      };
  }
}

/**
 * Moves the site to its new address. The rule: a domain connects and gets
 * checked on any plan, but the site is only published to it while the plan
 * may go live; starting Standard publishes, and that publish picks the live
 * domain up through siteUrl.
 */
async function republish(showId: string) {
  const show = await getShow(showId);
  if (!show || !canGoLive(show.plan)) return;
  try {
    await deploy(show, 'production', show.published ?? show.draft);
  } catch (error) {
    // The domain is live either way; the next publish uses it.
    console.error(`[domains] could not republish ${show.slug}`, error);
  }
}

const oneYearFrom = (now: Date) => {
  const next = new Date(now);
  next.setUTCFullYear(next.getUTCFullYear() + 1);
  return next.toISOString();
};

/**
 * Asks the host and registrar how a domain is doing and applies the answer.
 * Idempotent: tabs poll it every few seconds, and only the request that
 * moves the state runs what follows (deploy, refund).
 */
export async function refreshDomain(
  show: Show,
  name: string
): Promise<DomainView | null> {
  const entry = await getDomain(name);
  if (!entry || entry.showId !== show.id) return null;
  const { domain } = entry;

  if (domain.state === 'awaiting_dns') {
    const projectId = await projectOf(show);
    const next = nextDomain(domain, {
      type: 'dns_checked',
      status: await hostStatus(projectId, name)
    });
    const changed = JSON.stringify(next.domain) !== JSON.stringify(domain);
    if (
      changed &&
      (await moveDomain(name, 'awaiting_dns', next.domain)) &&
      next.domain.state === 'live'
    ) {
      await republish(show.id);
    }
  }

  if (domain.state === 'registering') {
    const order = await platform.registrar.orderStatus(domain.orderId);
    if (order.state === 'completed') {
      await attach(await projectOf(show), name);
      const next = nextDomain(domain, {
        type: 'order_completed',
        renewsAt: oneYearFrom(new Date())
      });
      if (await moveDomain(name, 'registering', next.domain)) {
        await republish(show.id);
      }
    } else if (order.state === 'failed') {
      const next = nextDomain(domain, {
        type: 'order_failed',
        reason: order.reason
      });
      if (await moveDomain(name, 'registering', next.domain)) {
        for (const effect of next.effects)
          await platform.billing.refund(effect.paymentId);
      }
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

/** Checks the name is free to use for this show, and clears failed attempts. */
async function makeRoom(show: Show, name: string): Promise<Outcome<null>> {
  const taken = await getDomain(name);
  if (taken && taken.showId !== show.id) {
    return fail(409, `${name} is already connected to another Starpod show.`);
  }
  const mine = await domainsOf(show.id);
  const current = mine.find(({ domain }) => !isStale(domain));
  if (current) {
    return fail(
      409,
      `Your show already uses ${current.name}. Remove it first to use another domain.`
    );
  }
  // An abandoned checkout is dropped too; if it is paid later, the payment
  // finds no purchase and is refunded.
  for (const stale of mine) await deleteDomain(stale.name);
  return { ok: true, value: null };
}

export async function connectDomain(
  show: Show,
  input: string
): Promise<Outcome<DomainView>> {
  const parsed = parseDomain(input, SITES_DOMAIN);
  if (!parsed.ok) return fail(400, parsed.problem);
  const { name } = parsed.domain;
  const existing = await getDomain(name);
  if (existing?.showId === show.id && existing.domain.source === 'own') {
    const view = await refreshDomain(show, name);
    return view ? { ok: true, value: view } : fail(404, 'Not found');
  }
  const room = await makeRoom(show, name);
  if (!room.ok) return room;

  const projectId = await projectOf(show);
  await attach(projectId, name);
  const status = await hostStatus(projectId, name);
  await saveDomain(show.id, name, ownDomain(status.records));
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
  const { domain } = entry;
  if (
    domain.source === 'purchase' &&
    (domain.state === 'registering' || domain.state === 'live')
  ) {
    return fail(
      409,
      'A domain you bought stays with your show. Email us to transfer it elsewhere.'
    );
  }
  if (domain.source === 'own' && show.projectId) {
    await detach(show.projectId, name);
  }
  await deleteDomain(name);
  // The site moves back to its free address.
  if (domain.state === 'live' && show.published && canGoLive(show.plan)) {
    try {
      await deploy(show, 'production', show.published);
    } catch (error) {
      console.error(`[domains] could not republish ${show.slug}`, error);
    }
  }
  return { ok: true, value: null };
}

export async function searchDomains(
  show: Show,
  query: string
): Promise<DomainQuote[]> {
  const names = searchNames(query, show.slug);
  return names.length > 0 ? platform.registrar.search(names) : [];
}

export async function checkoutDomain(
  show: Show,
  input: {
    name: string;
    contact: Contact;
    email: string;
    successUrl: string;
    cancelUrl: string;
  }
): Promise<Outcome<{ url: string }>> {
  const parsed = parseDomain(input.name, SITES_DOMAIN);
  if (!parsed.ok) return fail(400, parsed.problem);
  const { name } = parsed.domain;
  if (!isApex(name))
    return fail(400, 'Only a whole domain, like myshow.fm, can be bought.');

  const [quote] = await platform.registrar.search([name]);
  if (!quote?.available)
    return fail(409, `${name} is not available any more. Try another name.`);
  const room = await makeRoom(show, name);
  if (!room.ok) return room;

  const checkout = await platform.billing.checkoutDomain({
    showId: show.id,
    domain: name,
    price: quote.price,
    email: input.email,
    contact: input.contact,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl
  });
  await saveDomain(show.id, name, domainCheckout(quote.price, checkout.id));
  return { ok: true, value: { url: checkout.url } };
}
