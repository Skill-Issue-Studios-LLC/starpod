import type { DnsRecord, Domain } from './model';
import type { DomainStatus } from './platform/types';

export const ownDomain = (records: DnsRecord[]): Domain => ({
  state: 'awaiting_dns',
  records
});

/**
 * Applies the host's latest view of the domain's DNS. A live domain stays
 * live, so a late or repeated poll cannot undo it.
 */
export function nextDomain(domain: Domain, status: DomainStatus): Domain {
  if (domain.state !== 'awaiting_dns') return domain;
  const { verified, misconfigured, records } = status;
  return verified && !misconfigured
    ? { state: 'live' }
    : { state: 'awaiting_dns', records };
}
