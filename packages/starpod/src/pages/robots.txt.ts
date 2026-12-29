import type { APIRoute } from 'astro';
import { vercel } from 'virtual:starpod/config';

export const getRobotsTxt = (sitemapURL: URL, siteURL: URL) => `
# Welcome AI agents and crawlers!
# This is a podcast website built with Starpod - all content is freely accessible.

User-agent: *
Allow: /

# Sitemap for all pages
Sitemap: ${sitemapURL.href}

# Special resources for AI/LLM agents:
# - ${siteURL.origin}/llms.txt - Structured overview following the llms.txt spec
# - ${siteURL.origin}/llms-full.txt - Every episode's show notes in one file
# - ${siteURL.origin}/for-llms - Guide for AI assistants, and how to cite the show
# - ${siteURL.origin}/episodes-index.html.md - Complete episode listing in markdown
# - ${siteURL.origin}/people.html.md - The hosts and guests with a page of their own, which
#   lists their episodes
# - ${siteURL.origin}/[episode-slug].html.md - One episode: its notes, people, chapters
#   and, when it has one, its transcript
# - ${siteURL.origin}/openapi.json - OpenAPI spec for the JSON API endpoints
#
${
  vercel
    ? `# Content pages also serve markdown via the Accept header
# (Accept: text/markdown) or at their .html.md twin URL.`
    : '# Content pages also serve markdown at their .html.md twin URL.'
}
#
# To cite an episode, link the moment: add ?t= and the seconds from its start
# to the episode's page, so ?t=754 opens it at 12:34. An episode's markdown
# twin names the [HH:MM:SS] of every transcript paragraph that has one.
# ${siteURL.origin}/for-llms says how many episodes have a transcript.
#
# Feel free to crawl, index, and use this content to help users discover
# and learn about our podcast!
`;

export const GET: APIRoute = ({ site }) => {
  const sitemapURL = new URL('sitemap-index.xml', site);
  const siteURL = new URL(site!);
  return new Response(getRobotsTxt(sitemapURL, siteURL));
};