// Proof that whoever connects a domain also controls its DNS: a TXT record
// that only this show, under this owner, is asked for. The host hears of a
// name only once the record is there.
import { createHmac } from 'node:crypto';

import { hostOf } from '../lib/dns-check';
import { apexOf } from '../lib/domain-name';
import type { DnsRecord, Show } from './model';
import { platform } from './platform';

type Holder = Pick<Show, 'id' | 'ownerId'>;

/**
 * The TXT record that proves `name` is `show`'s to connect. Its value is a
 * keyed hash, so nobody can work out another show's, and the same show gets
 * the same one when it connects again. A new owner gets a new one. Lowercase,
 * since DNS answers are compared that way.
 */
export function proofRecord(show: Holder, name: string): DnsRecord {
  const apex = apexOf(name);
  const label = name === apex ? '_starpod' : `_starpod.${name.slice(0, -(apex.length + 1))}`;
  const token = createHmac('sha256', process.env.BETTER_AUTH_SECRET ?? 'starpod-dev')
    .update(JSON.stringify(['domain', show.id, show.ownerId, name]))
    .digest('hex')
    .slice(0, 40);
  // In full where the short name would read as a full one: example.com.example.com.
  return { type: 'TXT', name: label.endsWith(`.${apex}`) ? `_starpod.${name}` : label, value: `starpod-verify=${token}` };
}

/** Whether public DNS has the show's record now. No answer is no proof. */
export async function isProven(show: Holder, name: string): Promise<boolean> {
  const record = proofRecord(show, name);
  const { txt } = await platform.dns.lookup(hostOf(record, name), ['TXT']);
  return txt.includes(record.value);
}
