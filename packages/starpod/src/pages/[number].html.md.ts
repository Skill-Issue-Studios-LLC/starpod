import type { APIRoute } from 'astro';

import { numberAliases } from '../lib/number-aliases';
import { getAllEpisodes } from '../lib/rss';
import { episodeLabel } from '../lib/seo';

export async function getStaticPaths() {
  return [...numberAliases(await getAllEpisodes())].map(
    ([number, episode]) => ({ params: { number }, props: { episode } })
  );
}

/** Markdown has no redirect, so a number's twin says where the episode is. */
export const GET: APIRoute = ({ props, url }) => {
  const { episode } = props;
  const page = new URL(`/${episode.episodeSlug}`, url).href;

  return new Response(
    `# ${episodeLabel(episode.episodeNumber)}: ${episode.title}

${episode.description}

- [Full markdown](${page}.html.md): the show notes, links and transcript
- [Episode page](${page})
`,
    { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } }
  );
};
