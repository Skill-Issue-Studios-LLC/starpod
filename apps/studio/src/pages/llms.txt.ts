import type { APIRoute } from 'astro';

import { getGuides } from '../lib/guides';
import { llmsTxt } from '../lib/markdown';

export const GET: APIRoute = async ({ site }) =>
  new Response(`${llmsTxt(site!, await getGuides())}\n`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
