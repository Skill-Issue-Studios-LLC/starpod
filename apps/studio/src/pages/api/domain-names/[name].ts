import type { APIRoute } from 'astro';

import { parseDomain } from '../../../lib/domain-name';
import { SITES_DOMAIN } from '../../../server/platform';

export const prerender = false;

/** What connecting this name would connect: the connect form's hint. It reads only the name. */
export const GET: APIRoute = ({ params }) => Response.json(parseDomain(params.name ?? '', SITES_DOMAIN));
