import type { APIRoute } from 'astro';

import { landingMarkdown, markdown } from '../lib/markdown';

export const GET: APIRoute = ({ site }) => markdown(landingMarkdown(site!));
