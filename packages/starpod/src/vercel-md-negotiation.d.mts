export interface VercelRoute {
  src?: string;
  caseSensitive?: boolean;
  dest?: string;
  headers?: Record<string, string>;
  status?: number;
  handle?: string;
  has?: Array<{ type: string; key: string; value: string }>;
  continue?: boolean;
}

interface NegotiationRoute extends VercelRoute {
  src: string;
}

interface VercelOutputConfig {
  routes: VercelRoute[];
  [key: string]: unknown;
}

export const escapeRegex: (value: string) => string;
export function collectMarkdownPaths(staticDir: string): string[];
export function pagesToMarkdownPaths(pathnames: string[]): string[];
export function buildNegotiationRoutes(mdPaths: string[]): NegotiationRoute[];
export function patchConfig(
  config: VercelOutputConfig,
  mdPaths: string[],
  redirects?: VercelRoute[]
): { config: VercelOutputConfig; inserted: number };
export function main(
  outputDir?: string,
  mdPaths?: string[] | null,
  redirects?: VercelRoute[]
): void;
