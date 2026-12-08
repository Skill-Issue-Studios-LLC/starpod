// Pure domain-name handling, shared by the domain settings island and the
// server: what someone types becomes one name we connect, and a show's slug
// becomes a few names worth searching.

/** Suffixes under which a registrable name has three labels, not two. */
const TWO_LEVEL_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'me.uk',
  'ltd.uk',
  'plc.uk',
  'ac.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.nz',
  'net.nz',
  'org.nz',
  'co.za',
  'com.br',
  'com.mx',
  'com.ar',
  'co.jp',
  'co.in',
  'co.kr',
  'com.sg',
  'com.tr',
  'com.cn',
  'com.hk',
  'com.tw',
  'co.il'
]);

/** The registrable part of a host name: `podcast.example.co.uk` → `example.co.uk`. */
export function apexOf(name: string): string {
  const labels = name.split('.');
  const lastTwo = labels.slice(-2).join('.');
  return labels.slice(TWO_LEVEL_SUFFIXES.has(lastTwo) ? -3 : -2).join('.');
}

export const isApex = (name: string): boolean => apexOf(name) === name;

/**
 * The name to connect and, for an apex, its www twin, which redirects to it.
 * A subdomain like `podcast.example.com` stands alone.
 */
export type ConnectName = { name: string; www: string | null };

export type ParsedDomain =
  | { ok: true; domain: ConnectName }
  | { ok: false; problem: string };

const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;

/**
 * Accepts what people paste: `https://www.MyShow.fm/episodes`, `myshow.fm.`,
 * an internationalised name. `www.` in front of an apex is dropped, since the
 * apex is what we serve and www redirects to it.
 */
export function parseDomain(input: string, sitesDomain: string): ParsedDomain {
  let host = input.trim().toLowerCase();
  if (!host)
    return {
      ok: false,
      problem: 'Type the domain you want to use, like myshow.fm.'
    };
  host = host.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^[^/@]*@/, '');
  host = host.split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/\.$/, '');
  try {
    // Turns an internationalised name into the ASCII form DNS uses.
    host = new URL(`http://${host}`).hostname;
  } catch {
    return { ok: false, problem: `“${input.trim()}” is not a domain name.` };
  }
  const labels = host.split('.');
  if (
    labels.length < 2 ||
    host.length > 253 ||
    !labels.every((label) => LABEL.test(label)) ||
    !/^([a-z]{2,63}|xn--[a-z0-9-]+)$/.test(labels.at(-1)!)
  ) {
    return {
      ok: false,
      problem: `“${input.trim()}” is not a domain name. Try something like myshow.fm.`
    };
  }
  if (host === sitesDomain || host.endsWith(`.${sitesDomain}`)) {
    return {
      ok: false,
      problem: `That is already your free ${sitesDomain} address. Enter a domain you own.`
    };
  }
  if (host.startsWith('www.') && isApex(host.slice(4))) {
    host = host.slice(4);
  }
  return {
    ok: true,
    domain: { name: host, www: isApex(host) ? `www.${host}` : null }
  };
}

/** The endings we suggest, in the order we show them. */
export const SUGGESTED_TLDS = [
  'com',
  'fm',
  'show',
  'co',
  'net',
  'audio'
] as const;

/** A search box's text as a single domain label: "The Big Show!" → `thebigshow`. */
export const labelOf = (text: string): string =>
  text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63);

/**
 * The names to ask the registrar about: what was typed, if it is a full
 * name, then its label (or the show's slug) at each suggested ending.
 */
export function searchNames(query: string, slug: string): string[] {
  const typed = query.trim().toLowerCase();
  const exact = typed.includes('.') ? parseDomain(typed, '') : null;
  const name = exact?.ok ? exact.domain.name : null;
  const label = labelOf(name ? name.split('.')[0] : typed) || labelOf(slug);
  if (!label) return [];
  const names = [
    ...(name ? [name] : []),
    ...SUGGESTED_TLDS.map((tld) => `${label}.${tld}`)
  ];
  return [...new Set(names)];
}
