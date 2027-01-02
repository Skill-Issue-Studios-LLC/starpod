import type { APIRoute } from 'astro';

import { hostOf } from '../../../../../lib/dns-check';
import { getDomain, getShow } from '../../../../../server/db/store';
import { proofRecord } from '../../../../../server/domain-proof';
import { fakeControls } from '../../../../../server/platform';

export const prerender = false;

/** Stands in for adding the TXT record that proves the domain is the show's. */
export const POST: APIRoute = async ({ params }) => {
  const missing = () => new Response('Not found', { status: 404 });
  if (!fakeControls.addTxtRecord) return missing();
  const entry = await getDomain(params.name ?? '');
  const show = entry && (await getShow(entry.showId));
  if (!show) return missing();
  const record = proofRecord(show, entry.name);
  await fakeControls.addTxtRecord(hostOf(record, entry.name), record.value);
  return new Response(null, { status: 204 });
};
