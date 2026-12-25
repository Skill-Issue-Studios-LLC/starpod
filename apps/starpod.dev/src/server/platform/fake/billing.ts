import type { Billing, BillingEvent } from '../types';
import { readJson, updateJson } from './files';

const FILE = '.data/fake-billing.json';

type Session = { event: BillingEvent; email: string; successUrl: string; paid?: true };
type State = { sessions: Record<string, Session>; revoked?: string[] };
const empty: State = { sessions: {} };

/**
 * Checkout goes to /api/dev/checkout/<id>, which emits the session's event
 * (as Polar's webhook would after payment) and redirects to successUrl.
 */
function startCheckout(session: Session) {
  const id = `cs_fake_${crypto.randomUUID().slice(0, 8)}`;
  updateJson(FILE, empty, (state) => ({
    ...state,
    sessions: { ...state.sessions, [id]: session }
  }));
  return { id, url: `/api/dev/checkout/${id}` };
}

/** Pays for the checkout; its event is what Polar's webhook would bring. Paying again brings it again. */
export function payFakeCheckout(id: string): Session | undefined {
  const session = readJson(FILE, empty).sessions[id];
  if (session) {
    updateJson(FILE, empty, (state) => ({ ...state, sessions: { ...state.sessions, [id]: { ...session, paid: true as const } } }));
  }
  return session;
}

/** The subscriptions revoked so far. */
export const fakeRevoked = (): string[] => readJson(FILE, empty).revoked ?? [];

export const fakeBilling: Billing = {
  async checkoutSubscription({ showId, ownerId, email, successUrl }) {
    const subscriptionId = `sub_fake_${crypto.randomUUID().slice(0, 8)}`;
    return startCheckout({
      event: { showId, ownerId, subscriptionId, changes: [{ type: 'subscribed', subscriptionId, at: Date.now() }] },
      email,
      successUrl
    });
  },
  /** A fake webhook body is `{ "checkout": "<session id>" }`. */
  async parseWebhook(request) {
    const { checkout } = (await request.json()) as { checkout?: string };
    return (checkout && payFakeCheckout(checkout)?.event) || null;
  },
  /** The portal returns straight to the page, for the subscription's own customer. */
  async portalUrl(subscriptionId, email, returnUrl) {
    const session = Object.values(readJson(FILE, empty).sessions).find((s) => s.event.subscriptionId === subscriptionId);
    return session?.email.toLowerCase() === email.toLowerCase() ? returnUrl : null;
  },
  async openSubscriptions(showId) {
    const { sessions, revoked = [] } = readJson(FILE, empty);
    return Object.values(sessions).flatMap(({ event, paid }) =>
      paid && event.showId === showId && !revoked.includes(event.subscriptionId) ? [event.subscriptionId] : []
    );
  },
  async revokeSubscription(subscriptionId) {
    updateJson(FILE, empty, (state) => ({ ...state, revoked: [...(state.revoked ?? []), subscriptionId] }));
  }
};
