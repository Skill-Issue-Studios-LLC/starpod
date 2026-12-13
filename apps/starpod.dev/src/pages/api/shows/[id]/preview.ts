import type { APIRoute } from 'astro';

import { build } from '../../../../server/http';

export const prerender = false;

/** Builds the draft as a preview. */
export const POST: APIRoute = ({ params, locals }) => build(locals, params.id, 'preview');
