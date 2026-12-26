import type { APIRoute, GetStaticPaths } from 'astro';

import { personMarkdown } from '../../lib/person-markdown';
import { firstHeard, personPages, type PersonPage } from '../../lib/person-pages';
import { getShowInfo } from '../../lib/rss';

export const getStaticPaths = (async () =>
  [...(await personPages()).values()].map((person) => ({
    params: { person: person.slug },
    props: { person }
  }))) satisfies GetStaticPaths;

export const GET: APIRoute<{ person: PersonPage }> = async ({ props, site }) => {
  const { person } = props;
  const episodes = await Promise.all(
    person.episodes.map(async (episode) => ({
      episode,
      heard: await firstHeard(person, episode)
    }))
  );
  return new Response(
    personMarkdown(person, episodes, await getShowInfo(), site),
    { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } }
  );
};
