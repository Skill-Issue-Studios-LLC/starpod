import type { APIRoute, GetStaticPaths } from 'astro';

import { getCollections } from '../../lib/collections';
import { generateCollectionMarkdown } from '../../lib/llms';
import { markdownSource } from '../../lib/page-markdown';

export const getStaticPaths = (async () =>
  (await getCollections()).map((collection) => ({
    params: { slug: collection.slug },
    props: { collection }
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props: { collection }, site }) => {
  const intro = collection.intro && (await markdownSource(collection.intro));
  return new Response(generateCollectionMarkdown({ ...collection, intro }, site), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' }
  });
};
