// Domain-name handling that needs the public suffix list. For the server
// only: tldts brings the whole list, about 46 KB gzipped. The browser has
// domain-syntax.ts, and asks /api/domain-names for the rest.
import { getDomain } from 'tldts';

import { readDomain } from './domain-syntax';

/**
 * The registrable part of a host name, by the public suffix list:
 * `podcast.example.co.uk` → `example.co.uk`, `example.co.id` → itself.
 */
export function apexOf(name: string): string {
  return getDomain(name) ?? name.split('.').slice(-2).join('.');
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

/**
 * The name to connect for what someone typed (readDomain). `www.` in front
 * of an apex is dropped, since the apex is what we serve and www redirects
 * to it.
 */
export function parseDomain(input: string, sitesDomain: string): ParsedDomain {
  const read = readDomain(input, sitesDomain);
  if (!read.ok) return read;
  let { host } = read;
  if (host.startsWith('www.') && isApex(host.slice(4))) {
    host = host.slice(4);
  }
  return {
    ok: true,
    domain: { name: host, www: isApex(host) ? `www.${host}` : null }
  };
}
