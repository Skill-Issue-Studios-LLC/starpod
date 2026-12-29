import type { APIRoute } from 'astro';

import { agentsMarkdown } from '../lib/agents-doc';
import { markdown } from '../lib/markdown';

export const GET: APIRoute = ({ site }) => markdown(agentsMarkdown(site!));
