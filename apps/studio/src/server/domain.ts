import type { Domain } from './model';
import type { DomainStatus } from './platform/types';

/**
 * Applies the host's latest view of the domain's DNS. A live domain stays
 * live, so a late or repeated poll cannot undo it.
 */
export function nextDomain(domain: Domain, status: DomainStatus): Domain {
  if (domain.state !== 'awaiting_dns') return domain;
  const { verified, misconfigured, records } = status;
  if (verified && !misconfigured) return { state: 'live' };
  return domain.kept ? { state: 'awaiting_dns', records, kept: true } : { state: 'awaiting_dns', records };
}
