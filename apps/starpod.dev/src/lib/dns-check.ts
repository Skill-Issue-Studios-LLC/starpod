// Pure: compares the records a domain needs with what public DNS answers,
// names what is in the way, and says it in plain words.
import type { DnsRecord } from '../server/model';
import { apexOf } from './domain-name';

/** What public DNS answers for one host. A CNAME hides the A records behind it. */
export type HostLookup = {
  a: string[];
  aaaa: string[];
  cname: string[];
  txt: string[];
};
export const emptyLookup: HostLookup = { a: [], aaaa: [], cname: [], txt: [] };

export type Observed = {
  /** Keyed by full host name. */
  hosts: Record<string, HostLookup>;
  /** The apex's nameservers: they say where the DNS is edited. */
  nameservers: string[];
};

export type RecordCheck = DnsRecord & { host: string; found: boolean };

export type Issue =
  /** Another record answers where ours should. */
  | { type: 'stray'; host: string; recordType: 'A' | 'CNAME'; values: string[] }
  /** An IPv6 record still points at the old site. */
  | { type: 'aaaa'; host: string; values: string[] }
  /** Cloudflare's orange-cloud proxy hides our record behind its own. */
  | { type: 'proxied'; host: string };

/** `@` and `www` as people type them, against the domain they belong to. */
export function hostOf(record: DnsRecord, name: string): string {
  const apex = apexOf(name);
  if (record.name === '@' || record.name === '') return apex;
  if (record.name === apex || record.name.endsWith(`.${apex}`))
    return record.name;
  return `${record.name}.${apex}`;
}

const clean = (value: string) =>
  value.toLowerCase().replace(/\.$/, '').replace(/^"|"$/g, '');

// Addresses Vercel answers on. A CNAME-flattened apex resolves to these.
const VERCEL_V4 = [/^76\.76\.21\./, /^216\.198\.79\./, /^66\.33\.60\./];

const CLOUDFLARE_V4 = [
  '173.245.48.0/20',
  '103.21.244.0/22',
  '103.22.200.0/22',
  '103.31.4.0/22',
  '141.101.64.0/18',
  '108.162.192.0/18',
  '190.93.240.0/20',
  '188.114.96.0/20',
  '197.234.240.0/22',
  '198.41.128.0/17',
  '162.158.0.0/15',
  '104.16.0.0/13',
  '104.24.0.0/14',
  '172.64.0.0/13',
  '131.0.72.0/22'
];

const ipNumber = (ip: string) =>
  ip.split('.').reduce((total, part) => total * 256 + Number(part), 0);

const inRange = (ip: string, cidr: string) => {
  const [base, bits] = cidr.split('/');
  const size = 2 ** (32 - Number(bits));
  const start = Math.floor(ipNumber(base) / size) * size;
  return ipNumber(ip) >= start && ipNumber(ip) < start + size;
};

export const isCloudflareIp = (ip: string) =>
  CLOUDFLARE_V4.some((cidr) => inRange(ip, cidr));
const isVercelIp = (ip: string) =>
  VERCEL_V4.some((pattern) => pattern.test(ip));

/** Each record marked found or not, and whatever stands in its way. */
export function checkRecords(
  name: string,
  records: DnsRecord[],
  observed: Observed
): { records: RecordCheck[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const checks = records.map((record): RecordCheck => {
    const host = hostOf(record, name);
    const seen = observed.hosts[host] ?? emptyLookup;
    const want = clean(record.value);
    const pool = { A: seen.a, CNAME: seen.cname, TXT: seen.txt }[
      record.type
    ].map(clean);
    const found = pool.includes(want);

    if (record.type === 'A' && !found) {
      const proxied =
        observed.nameservers.some((ns) => ns.endsWith('.ns.cloudflare.com')) &&
        seen.a.length > 0 &&
        seen.a.every(isCloudflareIp);
      if (proxied) {
        issues.push({ type: 'proxied', host });
      } else if (seen.cname.length > 0) {
        issues.push({
          type: 'stray',
          host,
          recordType: 'CNAME',
          values: seen.cname
        });
      } else {
        const others = seen.a.filter((ip) => !isVercelIp(ip));
        if (others.length > 0)
          issues.push({ type: 'stray', host, recordType: 'A', values: others });
      }
    }
    if (record.type === 'A' && seen.aaaa.length > 0) {
      issues.push({ type: 'aaaa', host, values: seen.aaaa });
    }
    if (record.type === 'CNAME' && !found) {
      if (seen.cname.length > 0) {
        issues.push({
          type: 'stray',
          host,
          recordType: 'CNAME',
          values: seen.cname
        });
      } else if (seen.a.length > 0) {
        const proxied = observed.nameservers.some((ns) =>
          ns.endsWith('.ns.cloudflare.com')
        );
        issues.push(
          proxied && seen.a.every(isCloudflareIp)
            ? { type: 'proxied', host }
            : { type: 'stray', host, recordType: 'A', values: seen.a }
        );
      }
    }
    return { ...record, host, found };
  });
  return { records: checks, issues };
}

/** Where someone edits their DNS, so we can link the right how-to. */
export type DnsProvider = {
  name: string;
  helpUrl: string;
  /** One extra thing this provider needs, beyond adding the records. */
  tip?: string;
};

const PROVIDERS: { match: RegExp; provider: DnsProvider }[] = [
  {
    match: /\.ns\.cloudflare\.com$/,
    provider: {
      name: 'Cloudflare',
      helpUrl:
        'https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/',
      tip: 'Set each record to “DNS only” (grey cloud), not “Proxied” (orange cloud), or HTTPS cannot be turned on.'
    }
  },
  {
    match: /\.domaincontrol\.com$/,
    provider: {
      name: 'GoDaddy',
      helpUrl: 'https://www.godaddy.com/help/manage-dns-records-680',
      tip: 'If Forwarding is on under Domain Settings, turn it off: it replaces your records.'
    }
  },
  {
    match: /\.registrar-servers\.com$/,
    provider: {
      name: 'Namecheap',
      helpUrl:
        'https://www.namecheap.com/support/knowledgebase/article.aspx/434/2237/how-do-i-set-up-host-records-for-a-domain/',
      tip: 'Remove the parking page and URL Redirect records Namecheap adds by default.'
    }
  },
  {
    match: /\.(squarespacedns|googledomains)\.com$/,
    provider: {
      name: 'Squarespace',
      helpUrl: 'https://support.squarespace.com/hc/en-us/articles/360002101888',
      tip: 'Delete the Squarespace Defaults records for this domain first, or they will win.'
    }
  },
  {
    match: /\.porkbun\.com$/,
    provider: {
      name: 'Porkbun',
      helpUrl:
        'https://kb.porkbun.com/article/54-pointing-your-domain-to-hosting-with-a-records',
      tip: 'Delete the ALIAS and CNAME parking records Porkbun adds to new domains.'
    }
  }
];

export function dnsProviderOf(nameservers: string[]): DnsProvider | null {
  for (const ns of nameservers.map(clean)) {
    const hit = PROVIDERS.find(({ match }) => match.test(ns));
    if (hit) return hit.provider;
  }
  return null;
}

/** What the domain section says about one domain. */
export type Tone = 'waiting' | 'action' | 'done' | 'failed';
export type Status = { tone: Tone; title: string; detail: string };

/** The domain as the status line needs it: its machine state and what DNS shows. */
export type StatusInput =
  | {
      source: 'own';
      state: 'awaiting_dns';
      records: RecordCheck[];
      issues: Issue[];
      provider: DnsProvider | null;
    }
  | {
      source: 'own' | 'purchase';
      state: 'live';
      name: string;
      canGoLive: boolean;
      renewsAt?: string;
    }
  | { source: 'purchase'; state: 'checkout' }
  | { source: 'purchase'; state: 'registering' }
  | { source: 'purchase'; state: 'failed'; reason: string };

const list = (values: string[]) => values.join(', ');

function issueStatus(issue: Issue): Status {
  switch (issue.type) {
    case 'stray':
      return {
        tone: 'action',
        title: 'Found an old record pointing elsewhere — remove it',
        detail: `${issue.host} has ${issue.recordType === 'A' ? 'an' : 'a'} ${issue.recordType} record pointing to ${list(issue.values)}. Delete it where you added ours. If your registrar has domain forwarding or a parking page turned on, turn that off too.`
      };
    case 'aaaa':
      return {
        tone: 'action',
        title: 'Remove the AAAA record',
        detail: `${issue.host} also has an AAAA (IPv6) record pointing to ${list(issue.values)}. Some visitors would land there instead, so delete it.`
      };
    case 'proxied':
      return {
        tone: 'action',
        title: 'Turn off Cloudflare’s proxy',
        detail: `The record for ${issue.host} is proxied (orange cloud). Click the cloud so it turns grey and says “DNS only”, so HTTPS can be turned on.`
      };
  }
}

export function domainStatus(input: StatusInput): Status {
  switch (input.state) {
    case 'awaiting_dns': {
      if (input.issues.length > 0) return issueStatus(input.issues[0]);
      const found = input.records.filter((record) => record.found).length;
      if (input.records.length > 0 && found === input.records.length) {
        return {
          tone: 'waiting',
          title: 'Records found — turning on HTTPS…',
          detail:
            'Your DNS is right. We are getting the certificate now; this takes a minute or two.'
        };
      }
      return {
        tone: 'waiting',
        title:
          found > 0
            ? `Found ${found} of ${input.records.length} records — waiting for the rest…`
            : 'Waiting for your DNS…',
        detail:
          'This usually takes a few minutes, sometimes longer. We keep checking every 10 seconds, so you can close this page and come back.'
      };
    }
    case 'live': {
      const renews = input.renewsAt
        ? ` It renews on ${new Date(input.renewsAt).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}.`
        : '';
      return input.canGoLive
        ? {
            tone: 'done',
            title: 'Connected — HTTPS is on',
            detail: `Your site is served at https://${input.name}.${renews}`
          }
        : {
            tone: 'done',
            title: 'Connected — goes live when you start Standard',
            detail: `${input.name} is ready. Your site moves to it the moment you start Standard.${renews}`
          };
    }
    case 'checkout':
      return {
        tone: 'waiting',
        title: 'Waiting for your payment…',
        detail:
          'If you closed the checkout, remove this and choose the domain again.'
      };
    case 'registering':
      return {
        tone: 'waiting',
        title: 'Registering your domain…',
        detail:
          'Payment received. Registration usually takes under a minute; then we connect it and turn on HTTPS. Nothing to do here.'
      };
    case 'failed':
      return {
        tone: 'failed',
        title: failureTitle(input.reason),
        detail:
          'We refunded your payment in full. It reaches your card in 5–10 business days.'
      };
  }
}

function failureTitle(reason: string): string {
  switch (reason) {
    case 'price_mismatch':
      return 'The registrar’s price changed after you paid, so we did not buy it';
    case 'unavailable':
      return 'Someone registered this domain moments before you';
    default:
      return 'The registrar turned the order down';
  }
}
