import type { VercelRoute } from './vercel-md-negotiation.mjs';

export function numberRedirectRoutes(
  aliases: Iterable<[alias: string, page: string]>,
  base?: string
): VercelRoute[];
