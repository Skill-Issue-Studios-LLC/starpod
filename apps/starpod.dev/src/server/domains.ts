// A show's custom domain, end to end: connect one it owns, keep checking
// until it is live, then move the site to it. Connect, refresh and remove
// take turns under the show's domain lock; every state change goes through
// nextDomain and is saved with moveDomain, so the many tabs that poke at one
// domain apply each transition once.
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
import { CONTACT } from '../lib/product';
import {
  claimShow,
  getShowByClaimToken,
  reserveDomain,
  deleteDomain,
  deploymentsOf,
  domainsOf,
  getDomain,
  getShow,
  moveDomain,
  renewLock,
  type NamedDomain
} from './db/store';
import { nextDomain } from './domain';
import { isProven, proofRecord } from './domain-proof';
import type { DnsRecord, Domain, Show } from './model';
import { canGoLive } from './plan';
import { platform, SITES_DOMAIN } from './platform';
import { loaded } from './platform/on-first-call';
import type { DomainStatus } from './platform/types';
import { releaseLock, waitForLock } from './lock';
import { NO_SUCH_SHOW } from './owner';
import { Busy, mayServe, projectOf, rebuildPublished } from './publish';

/** One domain as the domain section shows it. */
export type DomainView = {
  name: string;
  /** The www twin that redirects to an apex. */
  www: string | null;
  state: Domain['state'];
  /** Still to be shown to be the owner's: `records` is the TXT record that does. */
  proving: boolean;
  /** While waiting for DNS: what to set, each marked found or not. */
  records: RecordCheck[];
  issues: Issue[];
  provider: DnsProvider | null;
  /** When the name is released if it hasn't verified by then (ISO); null once it has, or when kept. */
  releasesAt: string | null;
  /** Was live, and is the site's address while it is checked again. */
  kept: boolean;
  /** When it was connected (ISO): Remove names this connection, not a later one of the same name. */
  since: string;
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

/** How long a connected domain may wait for its DNS before its name is released. */
export const UNVERIFIED_MS = 7 * 24 * 60 * 60_000;

const wwwOf = (name: string) => (isApex(name) ? `www.${name}` : null);

/** Renews the domain lock right before a write at Vercel; see withDomainLock. */
type Fence = () => Promise<void>;

/** Serves the domain, and points its www twin at it. */
async function attach(projectId: string, name: string, fence: Fence) {
  await fence();
  await platform.hosting.addDomain(projectId, name);
  const www = wwwOf(name);
  if (www) {
    await fence();
    await platform.hosting.addDomain(projectId, www, name);
  }
}

/**
 * Puts a recorded domain's bindings back, but only an address the show
 * keeps: a live one, or a pending one Connect would still allow. A live one
 * is first marked `kept` and waiting for DNS, since re-adding can bring a
 * new verification challenge; refresh checks it from there, and it goes
 * live again once verified, even if reading its status here fails.
 */
async function restore(show: Show, projectId: string, entry: NamedDomain, fence: Fence, token: string) {
  const { name, domain } = entry;
  if (domain.state === 'awaiting_dns') {
    if (domain.attaching || (!domain.kept && (await barredFromNewDomains(show)))) return;
    await attach(projectId, name, fence);
    return;
  }
  if (!(await moveDomain(show.id, name, 'live', { state: 'awaiting_dns', records: [], kept: true }, token))) return;
  await attach(projectId, name, fence);
  await fence();
  const next = nextDomain({ state: 'awaiting_dns', records: [], kept: true }, await hostStatus(projectId, name));
  await moveDomain(show.id, name, 'awaiting_dns', next, token);
}

async function detach(projectId: string, name: string, fence: Fence) {
  const www = wwwOf(name);
  if (www) {
    await fence();
    await platform.hosting.removeDomain(projectId, www);
  }
  await fence();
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
  // Live only once both are: the twin redirects visitors too.
  return {
    verified: main.verified && (twin?.verified ?? true),
    misconfigured: main.misconfigured || (twin?.misconfigured ?? false),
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

/** The TXT record is right, but the host did not take the domain. */
const NOT_SET_UP: Status = {
  tone: 'waiting',
  title: 'The domain is yours, but setting it up failed',
  detail: `We keep trying while this page is open. If it stays this way, write to ${CONTACT}.`
};

/** Vercel didn't answer, so what the page shows is what we knew, and what public DNS has. */
const notChecked = (records: RecordCheck[]): Status => ({
  tone: 'waiting',
  title: 'We couldn’t check your domain just now',
  detail: `Our host isn’t answering. ${recordsWord(records)}We keep trying while this page is open. If it stays this way, write to ${CONTACT}.`
});

/** What is left for the owner to do at their DNS, from what public DNS has. A kept domain may have no records to show. */
function recordsWord(records: RecordCheck[]): string {
  if (records.length === 0) return '';
  const found = records.filter((record) => record.found).length;
  if (found === records.length) return 'Every record below is in place, so there is nothing to change. ';
  return found > 0
    ? `We found ${found} of the ${records.length} records below, so only the rest are still to add. `
    : 'The records below are still the ones to add. ';
}

/** What went wrong in the check a view follows: the host turned down a proved domain, or didn't answer. */
type Trouble = 'refused' | 'unchecked';

const renewWord = (show: Show) => (show.plan.state === 'paused' ? 'Resume' : 'Renew');

/** Nothing about the domain is checked until the plan may go live again. */
const planStatus = (show: Show): Status => ({
  tone: 'action',
  title: `${renewWord(show)} Standard to connect this domain`,
  detail: 'We are not checking its DNS while your plan is off. Records you have added can stay.'
});

async function viewOf(
  show: Show,
  { name, domain, since }: NamedDomain,
  trouble?: Trouble
): Promise<DomainView> {
  const base = {
    name,
    www: wwwOf(name),
    state: domain.state,
    proving: domain.state === 'awaiting_dns' && Boolean(domain.attaching),
    records: [] as RecordCheck[],
    issues: [] as Issue[],
    provider: null as DnsProvider | null,
    releasesAt: null as string | null,
    kept: domain.state === 'awaiting_dns' && Boolean(domain.kept),
    since: since.toISOString()
  };
  switch (domain.state) {
    case 'awaiting_dns': {
      const wanted = domain.attaching ? [proofRecord(show, name)] : domain.records;
      const observed = await observe(name, wanted);
      const { records, issues } = checkRecords(name, wanted, observed);
      const provider = dnsProviderOf(observed.nameservers);
      const status = domainStatus({
        state: 'awaiting_dns',
        records,
        issues,
        provider,
        proving: base.proving
      });
      return {
        ...base,
        records,
        issues,
        provider,
        releasesAt: domain.kept ? null : new Date(since.getTime() + UNVERIFIED_MS).toISOString(),
        status:
          !domain.kept && (await barredFromNewDomains(show))
            ? planStatus(show)
            : trouble === 'refused' && base.proving
              ? NOT_SET_UP
              : // What DNS shows to be wrong is still the owner's to fix.
                trouble === 'unchecked' && status.tone === 'waiting'
                ? notChecked(records)
                : status
      };
    }
    case 'live':
      return {
        ...base,
        status: domainStatus({
          state: 'live',
          name,
          canGoLive: canGoLive(show.plan),
          paused: show.plan.state === 'paused'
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

const BUSY = Symbol('busy');

/**
 * Runs `change` holding the show's domain lock: connect, refresh and remove
 * take turns, so none of them acts on a row another has half changed. The
 * host has no identity for a binding, so this, not a check of the row, is
 * what keeps their writes at Vercel in order. `fence` renews the lease
 * right before each write there, and stops a holder that lost it; writes
 * here carry `token`, so they land only while it is held. What a holder
 * that stalled past its lease does at Vercel anyway, the hourly
 * reconcileDomains takes back.
 */
async function withDomainLock<T>(
  showId: string,
  patienceMs: number,
  change: (fence: Fence, token: string) => Promise<T>
): Promise<T | typeof BUSY> {
  // Load the host's SDK before the lease starts, so loading can't outlast it.
  await loaded(platform.hosting);
  const token = crypto.randomUUID();
  if (!(await waitForLock('domain', showId, token, patienceMs))) return BUSY;
  try {
    return await change(async () => {
      if (!(await renewLock('domain', showId, token))) {
        throw new Busy('Your domain was changed by another request. Reload to see it.');
      }
    }, token);
  } finally {
    await releaseLock('domain', showId, token);
  }
}

const busy = () => fail(409, 'Your domain is being changed in another tab. Try again in a moment.');

/** The domain as it is now, if it is still the show's. */
async function currentView(show: Show, name: string, trouble?: Trouble): Promise<DomainView | null> {
  const latest = await getDomain(name);
  if (!latest || latest.showId !== show.id) return null;
  return viewOf((await getShow(show.id)) ?? show, latest, trouble);
}

/**
 * Whether the show's own project already serves the name. Studio puts a name
 * there only once it may, so such a one needs no TXT record: its attach was
 * cut short after the host had it.
 */
const hostHas = async (show: Show, name: string): Promise<boolean> =>
  Boolean(show.projectId) && (await platform.hosting.listDomains(show.projectId!)).includes(name);

/** For a question the host didn't answer: the page shows the domain as it stands, and asks again. */
const unanswered = (name: string) => (error: unknown) => {
  console.error(`[domains] could not check ${name}`, error);
  return 'unchecked' as const;
};

/**
 * Asks the host how a domain is doing and applies the answer. Tabs poll it
 * every few seconds: one at a time checks with the host, the others wait a
 * moment for its answer, and past that show the domain as it stands.
 */
export async function refreshDomain(
  show: Show,
  name: string
): Promise<DomainView | null> {
  const outcome = await withDomainLock(show.id, 2_000, async (fence, token) => {
    const entry = await getDomain(name);
    if (!entry || entry.showId !== show.id) return 'gone';
    const { domain } = entry;
    if (domain.state !== 'awaiting_dns') return 'checked';
    // Checking asks Vercel to verify, which would let a lapsed site gain
    // the address: it waits until the plan may go live again.
    const fresh = await getShow(show.id);
    if (!fresh || (!domain.kept && (await barredFromNewDomains(fresh)))) return 'checked';
    if (domain.attaching) {
      const had = await hostHas(fresh, name).catch(unanswered(name));
      if (had === 'unchecked') return had;
      if (!had && !(await isProven(fresh, name))) return 'checked';
      return (await attachOrKeep(fresh, name, had, fence, token)) === 'refused' ? 'refused' : 'checked';
    }
    const projectId = await projectOf(fresh);
    // Reading the status can ask Vercel to verify: a write there too.
    await fence();
    const status = await hostStatus(projectId, name).catch(unanswered(name));
    if (status === 'unchecked') return status;
    const next = nextDomain(domain, status);
    const changed = JSON.stringify(next) !== JSON.stringify(domain);
    // A kept address was the site's all along: going live again needs no rebuild.
    return changed && (await moveDomain(show.id, name, 'awaiting_dns', next, token)) && next.state === 'live' && !domain.kept
      ? 'live'
      : 'checked';
  });
  if (outcome === 'gone') return null;
  if (outcome === 'live') await republish(show.id);
  return currentView(show, name, outcome === 'refused' || outcome === 'unchecked' ? outcome : undefined);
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
  // So does one never recorded (its pending row aged into an error): the
  // host may have built it all the same.
  if (canGoLive(show.plan)) return false;
  return Boolean(show.published) || mayServe(show, await deploymentsOf(show.id));
}

const noNewDomain = (show: Show) =>
  fail(402, `${renewWord(show)} Standard to connect a domain to your site.`);

/**
 * Gives the host a reserved domain whose owner has proved it is theirs, and
 * records what DNS it wants. False if the plan ended meanwhile, and then the
 * host no longer has it. If it fails, what it attached comes off again,
 * unless the host `had` the name before: that binding is why the name needs
 * no proof. The name stays reserved either way, for another try.
 */
async function attachProven(show: Show, name: string, had: boolean, fence: Fence, token: string): Promise<boolean> {
  const projectId = await projectOf(show);
  // Entitled still, right before Vercel hears of it: a revocation may
  // have landed while the project was set up.
  const latest = await getShow(show.id);
  if (!latest || (await barredFromNewDomains(latest))) {
    // An attach that stopped halfway may have left a binding.
    await detach(projectId, name, fence);
    return false;
  }
  try {
    await attach(projectId, name, fence);
    // Reading the status can ask Vercel to verify: a write there too.
    await fence();
    const { records } = await hostStatus(projectId, name);
    if (!(await moveDomain(show.id, name, 'awaiting_dns', { state: 'awaiting_dns', records }, token))) {
      // The lease lapsed and another request took over: what this
      // attached, the hourly reconcileDomains takes back if it's stray.
      throw new Busy('Your domain was changed by another request. Reload to see it.');
    }
    return true;
  } catch (error) {
    // Saved, with only the answer lost: the host has to keep it.
    const saved = error instanceof Busy ? undefined : await getDomain(name).catch(() => undefined);
    if (saved?.showId === show.id && saved.domain.state === 'awaiting_dns' && !saved.domain.attaching) return true;
    // Taken back, still holding the lock. If that fails too, Remove or
    // another try finishes it.
    if (!had) {
      await detach(projectId, name, fence).catch((cleanup: unknown) =>
        console.error(`[domains] could not take ${name} back; Remove finishes it`, cleanup)
      );
    }
    throw error;
  }
}

/** attachProven, but a host that fails leaves the name reserved for the next check to try again. */
async function attachOrKeep(
  show: Show,
  name: string,
  had: boolean,
  fence: Fence,
  token: string
): Promise<'attached' | 'barred' | 'refused'> {
  try {
    return (await attachProven(show, name, had, fence, token)) ? 'attached' : 'barred';
  } catch (error) {
    // Another request has the domain now: this one has nothing to say of it.
    if (error instanceof Busy) throw error;
    console.error(`[domains] could not attach ${name}`, error);
    return 'refused';
  }
}

/**
 * Lets go of a name another show has only reserved, for a show that has
 * proved the name is its own. Not if the holder has proved it too, or the
 * host has it already. Called holding the asking show's lock, so it doesn't
 * wait for the holder's: two shows after each other's names can't deadlock.
 */
async function releaseReservation({ showId, name }: NamedDomain): Promise<boolean> {
  const outcome = await withDomainLock(showId, 0, async (fence, token) => {
    const entry = await getDomain(name);
    if (!entry) return true;
    if (entry.showId !== showId || entry.domain.state !== 'awaiting_dns' || !entry.domain.attaching) return false;
    const holder = await getShow(showId);
    if (holder && ((await isProven(holder, name)) || (await hostHas(holder, name)))) return false;
    if (holder?.projectId) await detach(holder.projectId, name, fence);
    return deleteDomain(showId, name, token);
  });
  return outcome === true;
}

/**
 * Reserves the name for the show and shows the TXT record that proves it is
 * the owner's. Vercel hears of it once that record is found, here or by
 * refreshDomain.
 */
export async function connectDomain(
  show: Show,
  input: string
): Promise<Outcome<DomainView>> {
  const parsed = parseDomain(input, SITES_DOMAIN);
  if (!parsed.ok) return fail(400, parsed.problem);
  const { name } = parsed.domain;
  const outcome = await withDomainLock(show.id, 15_000, async (fence, token) => {
    // A claim takes this lock too, so the owner can't change while it's held.
    const fresh = await getShow(show.id);
    if (fresh?.ownerId !== show.ownerId) return fail(404, NO_SUCH_SHOW);
    const holder = await getDomain(name);
    const taken = holder && holder.showId !== show.id ? holder : undefined;
    const existing = taken ? undefined : holder;
    const reservedOnly = taken?.domain.state === 'awaiting_dns' && taken.domain.attaching;
    if (taken && !reservedOnly) {
      return fail(409, `${name} is already connected to another Starpod show.`);
    }
    // Connected already, unless the host doesn't have it yet.
    const unfinished = existing?.domain.state === 'awaiting_dns' && existing.domain.attaching;
    if (existing && !unfinished) return null;
    if (await barredFromNewDomains(fresh)) {
      return noNewDomain(fresh);
    }
    if (!existing) {
      const [current] = await domainsOf(show.id);
      if (current) {
        return fail(409, `Your show already uses ${current.name}. Remove it first to use another domain.`);
      }
      if (taken) {
        // Reserving a name proves nothing, so it can't keep its owner out.
        if (!(await isProven(fresh, name))) {
          const record = proofRecord(fresh, name);
          return fail(
            409,
            `Another Starpod show has asked for ${name}. If it is yours, add a TXT record at ${hostOf(record, name)} with the value ${record.value}, then connect it again.`
          );
        }
        if (!(await releaseReservation(taken))) {
          return fail(409, `${name} is being connected to another Starpod show.`);
        }
      }
      // Recorded before the host hears of it, so any address attached is
      // one Studio can list and remove.
      if (!(await reserveDomain(show.id, name, { state: 'awaiting_dns', records: [], attaching: true }, token))) {
        return fail(409, `${name} was just connected to another Starpod show.`);
      }
    }
    const had = await hostHas(fresh, name).catch(unanswered(name));
    if (had === 'unchecked') return had;
    if (!had && !(await isProven(fresh, name))) return null;
    const attached = await attachOrKeep(fresh, name, had, fence, token);
    if (attached === 'refused') return 'refused';
    if (attached === 'attached') return null;
    await deleteDomain(show.id, name, token);
    return noNewDomain((await getShow(show.id)) ?? fresh);
  });
  if (outcome === BUSY) return busy();
  if (outcome && typeof outcome !== 'string') return outcome;
  // Refused or unanswered just now: the card says so, and its next check tries again.
  const view = outcome ? await currentView(show, name, outcome) : await refreshDomain(show, name);
  return view ? { ok: true, value: view } : fail(404, 'Not found');
}

export async function removeDomain(
  show: Show,
  name: string,
  /** The connection the owner confirmed removing (DomainView.since); any, if left out. */
  since?: string
): Promise<Outcome<null>> {
  const outcome = await withDomainLock(show.id, 15_000, async (fence, token) => {
    // The show as it is now: a project set up since `show` was read has the
    // domain too, and a plan that ended since may not put a pending one back.
    // A claim takes this lock too, so the owner can't change while it's held.
    const current = await getShow(show.id);
    if (current?.ownerId !== show.ownerId) return fail(404, NO_SUCH_SHOW);
    const entry = await getDomain(name);
    if (!entry || entry.showId !== show.id) return fail(404, 'Your show has no such domain.');
    if (since !== undefined && entry.since.toISOString() !== since) {
      return fail(409, `${name} was connected again in another tab. Reload to see it.`);
    }
    const { projectId } = current;
    if (projectId) {
      try {
        await detach(projectId, name, fence);
      } catch (error) {
        // An apex is two bindings: one gone and one not, put both back, so
        // the domain is whole while it stays listed. If that fails too, the
        // hourly reconcileDomains restores them. With the plan as it is
        // now: one that ended during the detach puts no pending one back.
        const latest = (await getShow(show.id)) ?? current;
        await restore(latest, projectId, entry, fence, token).catch(() => {});
        throw error;
      }
    }
    if (!(await deleteDomain(show.id, name, token))) {
      throw new Busy('Your domain was changed by another request. Reload to see it.');
    }
    // Whether it was the site's address: live, or kept while checked again.
    const { domain } = entry;
    return domain.state === 'live' || (domain.state === 'awaiting_dns' && domain.kept) ? 'served' : 'unused';
  });
  if (outcome === BUSY) return busy();
  if (typeof outcome !== 'string') return outcome;
  // The site moves back to its free address.
  const fresh = await getShow(show.id);
  if (outcome === 'served' && fresh?.published && canGoLive(fresh.plan)) {
    try {
      await rebuildPublished(fresh);
    } catch (error) {
      // The hourly pass (redeployIfStale) rebuilds for the free address.
      console.error(`[domains] could not republish ${show.slug}`, error);
    }
  }
  return { ok: true, value: null };
}

/**
 * Makes the show's project match Studio's records: takes off every domain
 * Studio has no record of for it, such as one a request that stalled past
 * its lock attached after Remove, and puts back any recorded binding that
 * is missing, such as an apex's www twin a failed Remove could not restore.
 * A domain still waiting whose DNS is right by now goes live, and the site
 * moves to it, so its owner needn't keep the page open. A pending domain of a lapsed site isn't put back, as it would be a new
 * address, and one that has not verified within UNVERIFIED_MS of being
 * connected is released, so nobody holds a name they can't point here.
 * Hourly, by the cron; it skips a show whose domain is being changed.
 */
/**
 * A show whose project setup failed after Connect reserved a name has
 * nothing on Vercel to detach, so a reservation unverified for a week just
 * goes. If the show has a project by now, the next pass releases it the
 * usual way.
 */
async function releaseWithoutProject(show: Show): Promise<string[]> {
  const outcome = await withDomainLock(show.id, 0, async (_fence, token) => {
    if ((await getShow(show.id))?.projectId) return [];
    const released: string[] = [];
    for (const { name, domain, since } of await domainsOf(show.id)) {
      if (domain.state !== 'awaiting_dns' || domain.kept || Date.now() - since.getTime() <= UNVERIFIED_MS) continue;
      if (await deleteDomain(show.id, name, token)) released.push(name);
    }
    return released;
  });
  return outcome === BUSY ? [] : outcome;
}

export async function reconcileDomains(
  show: Show
): Promise<{ removed: string[]; restored: string[]; released: string[] }> {
  const { projectId } = show;
  const none = { removed: [], restored: [], released: [] };
  if (!projectId) return { ...none, released: await releaseWithoutProject(show) };
  let wentLive = false;
  const pass = () => withDomainLock(show.id, 0, async (fence, token) => {
    const fresh = (await getShow(show.id)) ?? show;
    const barred = await barredFromNewDomains(fresh);
    const known = new Set([`${show.slug}.${SITES_DOMAIN}`]);
    const wanted: NamedDomain[] = [];
    const released: string[] = [];
    const present = new Set(await platform.hosting.listDomains(projectId));
    for (const entry of await domainsOf(show.id)) {
      const { name, domain } = entry;
      // Not verified in a week: the name comes off the project first, as
      // Remove does, then goes back for anyone to connect. One whose DNS is
      // right by now (verified, and configured to point here) stays, for the
      // next refresh to take live; asking can
      // verify it, so only for a show that may take a new address, and only
      // while Vercel still has both its bindings (a release that stopped
      // halfway may have detached one).
      if (domain.state === 'awaiting_dns' && !domain.kept && Date.now() - entry.since.getTime() > UNVERIFIED_MS) {
        const www = wwwOf(name);
        const whole = present.has(name) && (!www || present.has(www));
        // Asking can verify it, so whether the show may take a new address
        // is read again right here, not from the start of the pass: a
        // renewal saved since then keeps the name, a revocation releases it.
        const ask =
          !domain.attaching && whole && !(await barredFromNewDomains((await getShow(show.id)) ?? fresh));
        if (ask) await fence();
        const status = ask ? await hostStatus(projectId, name) : null;
        if (status?.verified && !status.misconfigured) {
          // Right by now: saved as refreshDomain would, so it can't expire
          // next pass, and the site moves to it once the lock is let go.
          const next = nextDomain(domain, status);
          if ((await moveDomain(show.id, name, 'awaiting_dns', next, token)) && next.state === 'live') wentLive = true;
        } else {
          await detach(projectId, name, fence);
          if (await deleteDomain(show.id, name, token)) released.push(name);
          // Detached already: not strays to take off again below.
          present.delete(name);
          if (www) present.delete(www);
          continue;
        }
      }
      const www = wwwOf(name);
      known.add(name);
      if (www) known.add(www);
      // One still attaching waits for its owner's TXT record; refresh attaches it.
      // A kept one was live: the site keeps it whatever the plan.
      const pending = domain.state === 'awaiting_dns';
      if (!(pending && (domain.attaching || (barred && !domain.kept)))) wanted.push(entry);
    }
    const removed = [...present].filter((name) => !known.has(name) && !name.endsWith('.vercel.app'));
    for (const name of removed) {
      await fence();
      await platform.hosting.removeDomain(projectId, name);
    }
    const restored: string[] = [];
    for (const entry of wanted) {
      const { name, domain } = entry;
      const www = wwwOf(name);
      if (!(present.has(name) && (!www || present.has(www)))) {
        await restore(fresh, projectId, entry, fence, token);
        restored.push(name);
        continue;
      }
      // Still waiting for its DNS, which may be right by now with nobody's
      // page open to see it, or back on the project after a repair that
      // stopped before asking. Asked on every pass until it's live. Asking
      // can verify it, so a new address only for a show that may take one now.
      if (domain.state === 'awaiting_dns' && (domain.kept || !(await barredFromNewDomains((await getShow(show.id)) ?? fresh)))) {
        await fence();
        const next = nextDomain(domain, await hostStatus(projectId, name));
        if ((await moveDomain(show.id, name, 'awaiting_dns', next, token)) && next.state === 'live') wentLive = true;
      }
    }
    return { removed, restored, released };
  });
  try {
    const outcome = await pass();
    return outcome === BUSY ? none : outcome;
  } finally {
    // Once the lock is let go, and even if the pass failed after saving it:
    // the next pass sees it live and wouldn't move the site again.
    if (wentLive) {
      await republish(show.id).catch((error: unknown) =>
        console.error(`[domains] could not move ${show.slug} to its domain`, error)
      );
    }
  }
}

/**
 * Claims the show a link names for `ownerId` (see claimShow) under its domain
 * lock, so no domain change the former owner started is half done when it
 * changes hands, and none starts after. A domain that was never live goes first:
 * its DNS is the former owner's to finish, which would move the new owner's
 * site. If Vercel won't let go of it, this throws and nothing is claimed.
 * If the claim is refused after all, the domain goes back on.
 * Undefined when the link is spent, 'busy' when the lock stays taken: the
 * link still works then, so the claim can be pressed again.
 */
export async function handOver(showId: string, claimToken: string, ownerId: string): Promise<Show | 'busy' | undefined> {
  const claimed = await withDomainLock(showId, 15_000, async (fence, token) => {
    const show = await getShowByClaimToken(claimToken);
    if (show?.id !== showId) return undefined;
    const { projectId } = show;
    const unfinished = (await domainsOf(showId)).filter(({ domain }) => domain.state !== 'live' && !domain.kept);
    // Refused, or failed: the owner keeps the show, and its domain. Read
    // again for the plan as it is now, and because a claim whose answer was
    // lost may have landed. If this fails, the hourly reconcileDomains does it.
    const putBack = async () => {
      try {
        const latest = await getShow(showId);
        if (!projectId || latest?.ownerId !== show.ownerId) return;
        for (const entry of unfinished) await restore(latest, projectId, entry, fence, token);
      } catch (error) {
        console.error(`[domains] could not put ${show.slug}'s domain back`, error);
      }
    };
    try {
      if (projectId) for (const { name } of unfinished) await detach(projectId, name, fence);
      const handed = await claimShow(claimToken, ownerId, token);
      if (!handed) await putBack();
      return handed;
    } catch (error) {
      await putBack();
      throw error;
    }
  });
  if (claimed !== BUSY) return claimed;
  // Nobody gets a deleted show's lock, and its link is spent.
  return (await getShowByClaimToken(claimToken)) ? 'busy' : undefined;
}
