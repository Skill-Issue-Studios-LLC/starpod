import type { APIRoute } from 'astro';
import * as v from 'valibot';

import { searchDomains } from '../../../../../server/domains';
import { ownedShow, problem } from '../../../../../server/owner';

export const prerender = false;

const QuerySchema = v.pipe(v.string(), v.maxLength(100));

/** Prices for the typed name and the show's name at a few endings. */
export const GET: APIRoute = async ({ params, request, url }) => {
  const owned = await ownedShow(request, params.id);
  if (owned instanceof Response) return owned;
  const query = v.safeParse(QuerySchema, url.searchParams.get('q') ?? '');
  if (!query.success) return problem(400, 'That search is too long.');
  try {
    return Response.json({
      results: await searchDomains(owned.show, query.output)
    });
  } catch (error) {
    console.error('[domains] search failed', error);
    return problem(
      502,
      'Domain search is not answering right now. Try again in a moment.'
    );
  }
};
