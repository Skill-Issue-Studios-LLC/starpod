// A show's visit counts, read from the host and kept for an hour, so an
// owner reloading settings doesn't ask Vercel each time.
import { getCache } from '@vercel/functions';

import { spanOf, total, type Period, type Visits } from '../lib/visits';
import type { Show } from './model';
import { platform } from './platform';

const KEEP_SECONDS = 60 * 60;

/** Null while nothing counts the show's visits: it was never built with counting on. */
export async function visitsOf(show: Pick<Show, 'projectId'>, period: Period): Promise<Visits | null> {
  if (!show.projectId) return null;
  // Whole keys: the default hashes them to 32 bits, where two shows can meet.
  const cache = getCache({ namespace: 'visits', keyHashFunction: (key) => key });
  const key = `${show.projectId}:${period}`;
  const kept = (await cache.get(key)) as Visits | null | undefined;
  if (kept) return kept;
  const visits = await platform.hosting.visits(show.projectId, spanOf(period, new Date()));
  // None isn't kept, nor no visits: the first may come any minute.
  if (visits && total(visits.steps).pageviews) await cache.set(key, visits, { ttl: KEEP_SECONDS });
  return visits;
}
