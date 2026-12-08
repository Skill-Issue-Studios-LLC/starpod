import type { DnsRecord, Domain, Usd } from './model';
import type { DomainStatus } from './platform/types';

export type DomainEvent =
  /** The host's latest view of an own domain's DNS. */
  | { type: 'dns_checked'; status: DomainStatus }
  /** After payment: the registrar took the order. */
  | { type: 'bought'; orderId: string; paymentId: string }
  /** After payment: the registrar refused it, e.g. the price changed. */
  | { type: 'buy_failed'; reason: string; paymentId: string }
  | { type: 'order_completed'; renewsAt: string }
  | { type: 'order_failed'; reason: string };

/** Something the caller must do because of a transition. */
export type DomainEffect = { type: 'refund'; paymentId: string };

export type DomainTransition = { domain: Domain; effects: DomainEffect[] };

export const ownDomain = (records: DnsRecord[]): Domain => ({
  source: 'own',
  state: 'awaiting_dns',
  records
});

export const domainCheckout = (quote: Usd, stripeSessionId: string): Domain => ({
  source: 'purchase',
  state: 'checkout',
  quote,
  stripeSessionId
});

const stay = (domain: Domain): DomainTransition => ({ domain, effects: [] });

/**
 * Events that do not apply to the domain's state leave it unchanged, so a
 * repeated webhook or poll cannot buy twice or refund twice.
 */
export function nextDomain(domain: Domain, event: DomainEvent): DomainTransition {
  switch (event.type) {
    case 'dns_checked': {
      if (domain.source !== 'own' || domain.state !== 'awaiting_dns') {
        return stay(domain);
      }
      const { verified, misconfigured, records } = event.status;
      return stay(
        verified && !misconfigured
          ? { source: 'own', state: 'live' }
          : { source: 'own', state: 'awaiting_dns', records }
      );
    }
    case 'bought':
      return domain.state === 'checkout'
        ? stay({
            source: 'purchase',
            state: 'registering',
            orderId: event.orderId,
            paymentId: event.paymentId
          })
        : stay(domain);
    case 'buy_failed':
      return domain.state === 'checkout'
        ? {
            domain: { source: 'purchase', state: 'failed', reason: event.reason },
            effects: [{ type: 'refund', paymentId: event.paymentId }]
          }
        : stay(domain);
    case 'order_completed':
      return domain.state === 'registering'
        ? stay({ source: 'purchase', state: 'live', renewsAt: event.renewsAt })
        : stay(domain);
    case 'order_failed':
      return domain.state === 'registering'
        ? {
            domain: { source: 'purchase', state: 'failed', reason: event.reason },
            effects: [{ type: 'refund', paymentId: domain.paymentId }]
          }
        : stay(domain);
  }
}
