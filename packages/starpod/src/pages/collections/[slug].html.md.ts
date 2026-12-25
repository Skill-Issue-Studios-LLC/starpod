import type { APIRoute, GetStaticPaths } from 'astro';

import { introSource } from '../../lib/collection-intro';
import { getCollections } from '../../lib/collections';
import { generateCollectionMarkdown } from '../../lib/llms';

export const getStaticPaths = (async () =>
  (await getCollections()).map((collection) => ({
    params: { slug: collection.slug },
    props: { collection }
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props: { collection }, site }) => {
  const intro = collection.intro && (await introSource(collection.intro));
  return new Response(generateCollectionMarkdown({ ...collection, intro }, site), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' }
  });
};
