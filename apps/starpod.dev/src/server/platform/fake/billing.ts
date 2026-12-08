import type { Billing, BillingEvent } from '../types';
import { readJson, updateJson } from './files';

const FILE = '.data/fake-billing.json';

type Session = { event: BillingEvent; successUrl: string };
type State = { sessions: Record<string, Session>; refunds: string[] };
const empty: State = { sessions: {}, refunds: [] };

/**
 * Checkout goes to /api/dev/checkout/<id>, which emits the session's event
 * (as Stripe's webhook would after payment) and redirects to successUrl.
 */
function startCheckout(event: BillingEvent, successUrl: string) {
  const id = `cs_fake_${crypto.randomUUID().slice(0, 8)}`;
  updateJson(FILE, empty, (state) => ({
    ...state,
    sessions: { ...state.sessions, [id]: { event, successUrl } }
  }));
  return { id, url: `/api/dev/checkout/${id}` };
}

export const fakeCheckoutSession = (id: string): Session | undefined =>
  readJson(FILE, empty).sessions[id];

export const fakeRefunds = (): string[] => readJson(FILE, empty).refunds;

export const fakeBilling: Billing = {
  async checkoutSubscription({ showId, successUrl }) {
    const id = `sub_fake_${crypto.randomUUID().slice(0, 8)}`;
    return startCheckout(
      { type: 'subscription', showId, change: { type: 'subscribed', stripeSubscriptionId: id } },
      successUrl
    );
  },
  async checkoutDomain({ showId, domain, email, successUrl }) {
    return startCheckout(
      {
        type: 'domain_paid',
        showId,
        domain,
        paymentId: `pi_fake_${crypto.randomUUID().slice(0, 8)}`,
        contact: {
          firstName: 'Fake',
          lastName: 'Registrant',
          email,
          phone: '+14155550123',
          address1: '1 Fake Street',
          city: 'San Francisco',
          state: 'CA',
          zip: '94107',
          country: 'US'
        }
      },
      successUrl
    );
  },
  async refund(paymentId) {
    updateJson(FILE, empty, (state) => ({ ...state, refunds: [...state.refunds, paymentId] }));
  },
  /** A fake webhook body is `{ "checkout": "<session id>" }`. */
  async parseWebhook(request) {
    const { checkout } = (await request.json()) as { checkout?: string };
    return (checkout && fakeCheckoutSession(checkout)?.event) || null;
  },
  async portalUrl(_subscriptionId, returnUrl) {
    return returnUrl;
  }
};
