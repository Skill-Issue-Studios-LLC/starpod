import * as v from 'valibot';

import { UsdSchema } from '../model';
import type { Registrar } from './types';

const API = 'https://api.vercel.com';

const SearchSchema = v.object({
  results: v.array(
    v.variant('available', [
      v.object({
        domain: v.string(),
        available: v.literal(true),
        price: UsdSchema,
        renewalPrice: UsdSchema
      }),
      v.object({ domain: v.string(), available: v.literal(false) })
    ])
  )
});

const ErrorSchema = v.object({
  error: v.optional(v.object({ code: v.optional(v.string()), message: v.optional(v.string()) })),
  code: v.optional(v.string()),
  message: v.optional(v.string())
});

const OrderSchema = v.object({
  status: v.picklist(['draft', 'purchasing', 'completed', 'failed']),
  error: v.optional(v.object({ code: v.string() }))
});

/** The Vercel Registrar API. Search needs no token; buying bills the team. */
export function vercelRegistrar(token: string, teamId: string | undefined): Registrar {
  const team = teamId ? `?teamId=${encodeURIComponent(teamId)}` : '';
  const auth = { Authorization: `Bearer ${token}` };

  return {
    async search(names) {
      const response = await fetch(`${API}/v1/registrar/domains/search`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domains: names })
      });
      if (!response.ok) {
        throw new Error(`Registrar search: ${response.status} ${await response.text()}`);
      }
      return v.parse(SearchSchema, await response.json()).results.map((result) =>
        result.available
          ? {
              name: result.domain,
              available: true,
              price: result.price,
              renewalPrice: result.renewalPrice
            }
          : { name: result.domain, available: false }
      );
    },

    async buy(name, years, expectedPrice, contact) {
      const response = await fetch(
        `${API}/v1/registrar/domains/${encodeURIComponent(name)}/buy${team}`,
        {
          method: 'POST',
          headers: { ...auth, 'Content-Type': 'application/json' },
          body: JSON.stringify({ autoRenew: true, years, expectedPrice, contactInformation: contact })
        }
      );
      const body: unknown = await response.json().catch(() => ({}));
      if (response.ok) {
        return { ok: true, orderId: v.parse(v.object({ orderId: v.string() }), body).orderId };
      }
      const parsed = v.safeParse(ErrorSchema, body);
      const code = parsed.success ? (parsed.output.error?.code ?? parsed.output.code) : undefined;
      const message =
        (parsed.success && (parsed.output.error?.message ?? parsed.output.message)) ||
        `Registrar refused the order (${response.status})`;
      return {
        ok: false,
        reason:
          code === 'expected_price_mismatch'
            ? 'price_mismatch'
            : code === 'domain_not_available'
              ? 'unavailable'
              : 'rejected',
        message
      };
    },

    async orderStatus(orderId) {
      const response = await fetch(
        `${API}/v1/registrar/orders/${encodeURIComponent(orderId)}${team}`,
        { headers: auth }
      );
      if (!response.ok) {
        throw new Error(`Registrar order: ${response.status} ${await response.text()}`);
      }
      const order = v.parse(OrderSchema, await response.json());
      switch (order.status) {
        case 'completed':
          return { state: 'completed' };
        case 'failed':
          return { state: 'failed', reason: order.error?.code ?? 'failed' };
        default:
          return { state: 'pending' };
      }
    }
  };
}
