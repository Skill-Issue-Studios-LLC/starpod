// The domain endpoints, as the island calls them. Errors come back as
// `{ error }` with a sentence fit to show.
import { errorOf } from '../../lib/api-error';
import type { ParsedDomain } from '../../lib/domain-name';
import type { DomainView } from '../../server/domains';

export type { DomainView };

export class ApiError extends Error {
  /** `status` is null when no answer came. */
  constructor(message: string, readonly status: number | null) {
    super(message);
  }
}

/** The domain is no longer the show's: removed in another tab, or released unverified. */
export const isGone = (error: unknown) => error instanceof ApiError && error.status === 404;

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: init?.body ? { 'content-type': 'application/json' } : undefined
  }).catch(() => null);
  if (!response?.ok) throw new ApiError(await errorOf(response), response?.status ?? null);
  if (response.status === 204) return null as T;
  return response.json().catch(async () => {
    throw new ApiError(await errorOf(null), null);
  });
}

export const domainsApi = (showId: string) => {
  const base = `/api/shows/${encodeURIComponent(showId)}/domains`;
  const one = (name: string) => `${base}/${encodeURIComponent(name)}`;
  return {
    list: () => call<{ domains: DomainView[] }>(base),
    connect: (name: string) =>
      call<DomainView>(base, {
        method: 'POST',
        body: JSON.stringify({ name })
      }),
    refresh: (name: string) =>
      call<DomainView>(`${one(name)}/refresh`, { method: 'POST' }),
    /** `since`: the connection the owner confirmed, so a later one of the same name stays. */
    remove: (name: string, since: string) =>
      call<null>(`${one(name)}?since=${encodeURIComponent(since)}`, { method: 'DELETE' })
  };
};

/** What connecting `host` would connect: whether it is an apex takes the public suffix list, which the server has. */
export const nameToConnect = (host: string, signal: AbortSignal) =>
  call<ParsedDomain>(`/api/domain-names/${encodeURIComponent(host)}`, { signal });

export type DomainsApi = ReturnType<typeof domainsApi>;

/** Sent on window with the site's address (`detail`) whenever it changes. */
export const SITE_URL_EVENT = 'starpod:site-url';
