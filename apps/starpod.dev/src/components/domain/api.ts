// The domain endpoints, as the island calls them. Errors come back as
// `{ error }` with a sentence fit to show.
import type { DomainView } from '../../server/domains';
import type { Contact, DomainQuote } from '../../server/platform/types';

export type { DomainView, DomainQuote, Contact };

export class ApiError extends Error {}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new ApiError(
      body?.error ?? 'Something went wrong on our side. Try again in a moment.'
    );
  }
  return (response.status === 204 ? null : await response.json()) as T;
}

export const domainsApi = (showId: string) => {
  const base = `/api/shows/${encodeURIComponent(showId)}/domains`;
  const one = (name: string) => `${base}/${encodeURIComponent(name)}`;
  return {
    list: () => call<{ domains: DomainView[]; email: string }>(base),
    connect: (name: string) =>
      call<DomainView>(base, {
        method: 'POST',
        body: JSON.stringify({ name })
      }),
    refresh: (name: string) =>
      call<DomainView>(`${one(name)}/refresh`, { method: 'POST' }),
    remove: (name: string) => call<null>(one(name), { method: 'DELETE' }),
    search: (query: string, signal: AbortSignal) =>
      call<{ results: DomainQuote[] }>(
        `${base}/search?q=${encodeURIComponent(query)}`,
        { signal }
      ),
    checkout: (name: string, contact: Contact, returnTo: string) =>
      call<{ url: string }>(`${base}/checkout`, {
        method: 'POST',
        body: JSON.stringify({ name, contact, returnTo })
      })
  };
};

export type DomainsApi = ReturnType<typeof domainsApi>;

export const dollars = (amount: number) =>
  amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
