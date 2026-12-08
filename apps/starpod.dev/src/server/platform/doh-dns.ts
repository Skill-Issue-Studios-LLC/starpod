import * as v from 'valibot';

import { emptyLookup, type HostLookup } from '../../lib/dns-check';
import type { Dns } from './types';

// Cloudflare's public resolver over HTTPS: what the world sees, not what the
// host has cached. Answers only advise the customer; the host decides.
const RESOLVER = 'https://cloudflare-dns.com/dns-query';
const TYPES = { A: 1, NS: 2, CNAME: 5, TXT: 16, AAAA: 28 } as const;

const AnswerSchema = v.object({
  Answer: v.optional(v.array(v.object({ name: v.string(), type: v.number(), data: v.string() })), [])
});

async function query(name: string, type: keyof typeof TYPES) {
  try {
    const response = await fetch(`${RESOLVER}?name=${encodeURIComponent(name)}&type=${type}`, {
      headers: { accept: 'application/dns-json' },
      signal: AbortSignal.timeout(3000)
    });
    if (!response.ok) return [];
    const parsed = v.safeParse(AnswerSchema, await response.json());
    return parsed.success ? parsed.output.Answer : [];
  } catch {
    return [];
  }
}

const bare = (value: string) => value.replace(/\.$/, '').replace(/^"|"$/g, '').toLowerCase();

export const dohDns: Dns = {
  async lookup(host, types) {
    const answers = await Promise.all(types.map((type) => query(host, type)));
    const all = answers.flat();
    // A CNAME's target answers the A and AAAA queries too; those belong to
    // the target, not to this host.
    const cname = all.filter((a) => a.type === TYPES.CNAME && bare(a.name) === host).map((a) => bare(a.data));
    const own = (type: number) =>
      cname.length > 0 ? [] : [...new Set(all.filter((a) => a.type === type).map((a) => bare(a.data)))];
    const lookup: HostLookup = {
      ...emptyLookup,
      a: own(TYPES.A),
      aaaa: own(TYPES.AAAA),
      cname: [...new Set(cname)],
      txt: all.filter((a) => a.type === TYPES.TXT).map((a) => bare(a.data))
    };
    return lookup;
  },
  async nameservers(apex) {
    return (await query(apex, 'NS')).filter((a) => a.type === TYPES.NS).map((a) => bare(a.data));
  }
};
