import type { APIRoute } from 'astro';

import { aboutMarkdown } from '../lib/about';
import { markdown } from '../lib/markdown';

export const GET: APIRoute = ({ site }) => markdown(aboutMarkdown(site!));
