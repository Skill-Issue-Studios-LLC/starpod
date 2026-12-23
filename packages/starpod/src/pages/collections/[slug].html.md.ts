import type { APIRoute, GetStaticPaths } from 'astro';

import { getCollections } from '../../lib/collections';
import { generateCollectionMarkdown } from '../../lib/llms';

export const getStaticPaths = (async () =>
  (await getCollections()).map((collection) => ({
    params: { slug: collection.slug },
    props: { collection }
  }))) satisfies GetStaticPaths;

export const GET: APIRoute = ({ props, site }) =>
  new Response(generateCollectionMarkdown(props.collection, site), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' }
  });
