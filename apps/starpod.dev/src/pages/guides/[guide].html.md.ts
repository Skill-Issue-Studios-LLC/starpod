import type { APIRoute, GetStaticPaths } from 'astro';

import { getGuides } from '../../lib/guides';
import { markdown } from '../../lib/markdown';

export const getStaticPaths = (async () =>
  (await getGuides()).map((guide) => ({ params: { guide: guide.id }, props: { guide } }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props: { guide } }) =>
  markdown(`# ${guide.data.title}\n\n> ${guide.data.description}\n\n${guide.body}`);
