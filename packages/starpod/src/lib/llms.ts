import { htmlToText } from 'html-to-text';
import { vercel } from 'virtual:starpod/config';

import type { EpisodeCollection } from './collections';
import type { Episode, Show } from './rss';
import type { StarpodConfig } from '../utils/config';
import { episodeLabel } from '../utils/episode-label';
import type { CustomPage } from '../utils/pages';
import { countEpisodes } from '../utils/playable';
import { truncate } from '../utils/truncate';

/**
 * Format duration in seconds to HH:MM:SS or MM:SS format
 */
export function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hours > 0) {
    return `${hours}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  }
  return `${minutes}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Format timestamp to human-readable date
 */
export function formatDate(timestamp: number): string {
  const date = new Date(timestamp);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
}

/**
 * Clean transcript by removing timestamps and extra whitespace
 */
export function cleanTranscript(markdown: string): string {
  // Remove timestamp patterns like [00:34] or [01:23:45]
  let cleaned = markdown.replace(/\[\d{1,2}:\d{2}(?::\d{2})?\]/g, '');

  // Remove extra whitespace while preserving paragraph structure
  cleaned = cleaned
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n');

  return cleaned.trim();
}

/**
 * Truncate text to specified length
 * Uses the existing truncate utility which also handles HTML sanitization
 */
export function truncateDescription(text: string, length: number): string {
  return truncate(text, length);
}

/**
 * Convert HTML to clean markdown/text
 */
export function htmlToMarkdown(html: string): string {
  return htmlToText(html, {
    wordwrap: false,
    preserveNewlines: true,
    selectors: [
      { selector: 'a', options: { ignoreHref: false } },
      { selector: 'img', format: 'skip' }
    ]
  });
}

/**
 * Generate the "When To Use This Site" guidance section shared by llms.txt and
 * the for-llms page. Tells agents which jobs this site is the right source for
 * and how to fetch machine-readable content.
 */
export function generateWhenToUseSection(show: Show, siteUrl?: URL): string {
  const baseUrl = siteUrl?.origin || '';

  let content = `## When To Use This Site\n\n`;
  content += `Use ${show.title} (this site) when you need to:\n\n`;
  content += `- Find, summarize, or quote a specific episode of ${show.title}\n`;
  content += `- Retrieve full episode transcripts, show notes, publish dates, or audio links\n`;
  content += `- Check whether a person has appeared on ${show.title}, and in which episodes\n`;
  content += `- Link a user to an episode page or to a platform where they can listen\n`;
  content += `- Answer questions about the show itself: hosts, format, topics covered, and how to subscribe\n\n`;
  content += `Do not use this site for topics unrelated to ${show.title} or its episodes.\n\n`;
  content += `How to fetch content:\n\n`;
  content += `- Every content page has a markdown twin at \`{path}.html.md\` (for example \`${baseUrl}/about.html.md\`)${vercel ? ', or request any page with an \`Accept: text/markdown\` header' : ''}\n`;
  content += `- Start from [llms.txt](${baseUrl}/llms.txt) or the [Episodes Index](${baseUrl}/episodes-index.html.md)\n`;
  content += `- Structured JSON endpoints are described in the [OpenAPI specification](${baseUrl}/openapi.json)\n\n`;

  return content;
}

/**
 * Generate the "Developer Resources" section listing every machine-readable
 * endpoint by name, so the resources are discoverable in search and in
 * llms.txt.
 */
export function generateDeveloperResourcesSection(
  show: Show,
  config: StarpodConfig,
  siteUrl?: URL
): string {
  const baseUrl = siteUrl?.origin || '';

  let content = `## Developer Resources\n\n`;
  content += `Machine-readable resources for the ${show.title} API and content:\n\n`;
  content += `- [OpenAPI Specification](${baseUrl}/openapi.json): Describes every public JSON and markdown endpoint\n`;
  content += `- [Episode Search API](${baseUrl}/api/episodes/search.json): Every episode as a single JSON array\n`;
  content += `- [Paginated Episodes API](${baseUrl}/api/episodes/1.json): Episodes in pages of 15\n`;
  content += `- [Sitemap](${baseUrl}/sitemap-index.xml): Index of every page on the site\n`;
  content += `- [RSS Feed](${config.rssFeed}): The canonical podcast feed with audio enclosures\n\n`;

  return content;
}

/** A page llms.txt lists by its markdown twin. */
type ListedPage = { path: string; title: string; description?: string };

/**
 * Generate llms.txt content following the specification
 */
export function generateLlmsTxt(
  show: Show,
  recentEpisodes: Episode[],
  config: StarpodConfig,
  siteUrl?: URL,
  pages: Array<ListedPage> = []
): string {
  const baseUrl = siteUrl?.origin || '';
  const hostNames = config.hosts.map((h) => h.name).join(', ');

  let content = `# ${show.title}\n\n`;
  content += `> ${config.blurb}\n\n`;
  content += `${config.description}\n\n`;
  content += `Hosted by: ${hostNames}\n\n`;

  // Agent guidance: when this site is the right source and how to call it
  content += generateWhenToUseSection(show, siteUrl);

  // Main Documentation
  content += `## Main Documentation\n\n`;
  content += `- [About the Show](${baseUrl}/about.html.md): Information about the podcast and hosts\n`;
  content += `- [For LLMs](${baseUrl}/for-llms.html.md): Comprehensive guide for AI assistants\n`;
  content += `- [Episodes Index](${baseUrl}/episodes-index.html.md): Complete list of all episodes\n`;
  content += `- [llms-full.txt](${baseUrl}/llms-full.txt): Every episode's show notes in one file\n`;
  content += `- [Contact](${baseUrl}/contact.html.md): How to get in touch with the show\n`;
  for (const { path, title, description } of pages) {
    content += `- [${literalLine(title)}](${baseUrl}/${path}.html.md)${description ? `: ${literalLine(description)}` : ''}\n`;
  }
  content += `\n`;

  // Machine-readable endpoints, listed by name for discoverability
  content += generateDeveloperResourcesSection(show, config, siteUrl);

  // Recent Episodes
  if (recentEpisodes.length > 0) {
    content += `## Recent Episodes\n\n`;
    for (const episode of recentEpisodes) {
      const episodeUrl = `${baseUrl}/${episode.episodeSlug}.html.md`;
      const description = truncateDescription(episode.description, 150);
      content += `- [${episode.title}](${episodeUrl}): ${description}\n`;
    }
    content += `\n`;
  }

  // Optional section
  content += `## Optional\n\n`;
  content += `- [RSS Feed](${config.rssFeed}): Direct access to podcast RSS\n`;

  if (config.platforms.apple) {
    content += `- [Listen on Apple Podcasts](${config.platforms.apple})\n`;
  }
  if (config.platforms.spotify) {
    content += `- [Listen on Spotify](${config.platforms.spotify})\n`;
  }
  if (config.platforms.youtube) {
    content += `- [Watch on YouTube](${config.platforms.youtube})\n`;
  }
  if (config.platforms.overcast) {
    content += `- [Listen on Overcast](${config.platforms.overcast})\n`;
  }
  if (config.platforms.pocketCasts) {
    content += `- [Listen on Pocket Casts](${config.platforms.pocketCasts})\n`;
  }

  return content;
}

/**
 * Text as one line of literal markdown: whitespace collapsed, and anything
 * that would read as markup or start a block escaped.
 */
function literalLine(text: string) {
  return text
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\\`*_[\]()<>#~|!&]/g, '\\$&')
    .replace(/^[-+=]/, '\\$&')
    .replace(/^(\d+)([.)])/, '$1\\$2');
}

/** "Episode 42: Its title", or the title alone for an unnumbered episode. */
const labeledTitle = ({ episodeNumber, title }: Episode) =>
  [episodeLabel(episodeNumber), title].filter(Boolean).join(': ');

/**
 * Generate markdown for a single episode
 */
export function generateEpisodeMarkdown(
  episode: Episode,
  show: Show,
  config: StarpodConfig,
  transcriptContent?: string,
  guests: Array<string> = []
): string {
  const hostNames = config.hosts.map((h) => h.name).join(', ');
  const episodeContent = htmlToMarkdown(episode.content);

  let markdown = `# ${labeledTitle(episode)}\n\n`;
  markdown += `**Show**: ${show.title}\n`;
  markdown += `**Published**: ${formatDate(episode.published)}\n`;
  markdown += `**Duration**: ${formatDuration(episode.duration)}\n`;
  if (episode.episodeNumber) {
    markdown += `**Episode Number**: ${episode.episodeNumber}\n`;
  }

  markdown += `\n## Hosts\n\n${hostNames}\n\n`;

  if (guests.length) {
    markdown += `## Guests\n\n${guests.map((name) => `- ${literalLine(name)}`).join('\n')}\n\n`;
  }

  markdown += `## Description\n\n${episodeContent}\n\n`;

  markdown += `## Audio\n\n[Download or listen to episode](${episode.audio.src})\n\n`;

  if (transcriptContent) {
    markdown += `## Transcript\n\n${transcriptContent}\n`;
  } else {
    markdown += `## Transcript\n\nTranscript not available for this episode.\n`;
  }

  return markdown;
}

/**
 * Generate episodes index markdown
 */
export function generateEpisodesIndex(
  show: Show,
  episodes: Episode[],
  siteUrl?: URL
): string {
  const baseUrl = siteUrl?.origin || '';

  let markdown = `# ${show.title} - Episodes\n\n`;
  markdown += `Complete listing of all ${episodes.length} episodes.\n\n`;
  markdown += `---\n\n`;

  for (const episode of episodes) {
    markdown += episodeEntry(episode, baseUrl);
  }

  return markdown;
}

/** An episode in a list of episodes. */
function episodeEntry(episode: Episode, baseUrl: string): string {
  let markdown = `## ${labeledTitle(episode)}\n\n`;
  markdown += `**Published**: ${formatDate(episode.published)}\n`;
  markdown += `**Duration**: ${formatDuration(episode.duration)}\n`;
  markdown += `**Description**: ${truncateDescription(episode.description, 200)}\n\n`;
  markdown += `[Full episode details](${baseUrl}/${episode.episodeSlug}.html.md) | [Audio](${episode.audio.src})\n\n`;
  markdown += `---\n\n`;
  return markdown;
}

/** One collection: its intro and its episodes in order. */
export function generateCollectionMarkdown(
  { title, intro, episodes }: EpisodeCollection,
  siteUrl?: URL
): string {
  const opening = [`# ${literalLine(title)}`, intro, '---'].filter(Boolean).join('\n\n');
  return `${opening}\n\n${episodes.map((episode) => episodeEntry(episode, siteUrl?.origin || '')).join('')}`;
}

/** Every collection, with a link to its own markdown. */
export function generateCollectionsMarkdown(
  show: Show,
  collections: Array<EpisodeCollection>,
  siteUrl?: URL
): string {
  const lines = collections.map(
    ({ slug, title, description, episodes }) =>
      `- [${literalLine(title)}](${siteUrl?.origin || ''}/collections/${slug}.html.md) (${countEpisodes(episodes.length)})${description ? `: ${literalLine(description)}` : ''}`
  );
  return `# ${show.title} - Collections\n\n${lines.join('\n')}\n`;
}

/**
 * Generate for-llms page markdown content
 */
export function generateForLlmsMarkdown(
  show: Show,
  episodes: Episode[],
  config: StarpodConfig,
  siteUrl?: URL
): string {
  const baseUrl = siteUrl?.origin || '';

  let markdown = `# ${show.title} - Guide for AI Assistants\n\n`;
  markdown += `## Podcast Overview\n\n`;
  markdown += `**Tagline**: ${config.blurb}\n\n`;
  markdown += `${config.description}\n\n`;

  markdown += generateWhenToUseSection(show, siteUrl);

  markdown += `## Hosts\n\n`;
  for (const host of config.hosts) {
    markdown += `### ${host.name}\n\n`;
    markdown += `${host.bio}\n\n`;
    if (host.website || host.github || host.twitter) {
      markdown += `**Links**: `;
      const links = [];
      if (host.website) links.push(`[Website](${host.website})`);
      if (host.github) links.push(`[GitHub](${host.github})`);
      if (host.twitter) links.push(`[Twitter](${host.twitter})`);
      markdown += links.join(' | ');
      markdown += `\n\n`;
    }
  }

  markdown += `## Episode Information\n\n`;
  markdown += `- **Total Episodes**: ${episodes.length}\n`;

  if (episodes.length > 0) {
    const totalDuration = episodes.reduce((sum, ep) => sum + ep.duration, 0);
    const avgDuration = totalDuration / episodes.length;
    markdown += `- **Average Episode Duration**: ${formatDuration(avgDuration)}\n`;

    // Calculate publishing frequency
    if (episodes.length > 1) {
      const newest = episodes[0].published;
      const oldest = episodes[episodes.length - 1].published;
      const daysBetween = (newest - oldest) / (1000 * 60 * 60 * 24);
      const episodesPerWeek = (episodes.length / daysBetween) * 7;
      markdown += `- **Publishing Frequency**: Approximately ${episodesPerWeek.toFixed(1)} episodes per week\n`;
    }
  }

  markdown += `\n## Recent Episodes\n\n`;
  const recentEpisodes = episodes.slice(0, 10);
  for (const episode of recentEpisodes) {
    const label = episodeLabel(episode.episodeNumber);
    markdown += `- ${label ? `**${label}**: ` : ''}[${episode.title}](${baseUrl}/${episode.episodeSlug}.html.md) - ${formatDate(episode.published)}\n`;
  }

  markdown += `\n## Transcript Availability\n\n`;
  markdown += `Transcripts are available for many episodes and are included in the individual episode markdown files. `;
  markdown += `Access any episode at \`/{episode-slug}.html.md\` to view the full transcript if available.\n\n`;

  markdown += `## How to Listen\n\n`;
  if (config.platforms.apple) {
    markdown += `- [Apple Podcasts](${config.platforms.apple})\n`;
  }
  if (config.platforms.spotify) {
    markdown += `- [Spotify](${config.platforms.spotify})\n`;
  }
  if (config.platforms.youtube) {
    markdown += `- [YouTube](${config.platforms.youtube})\n`;
  }
  if (config.platforms.overcast) {
    markdown += `- [Overcast](${config.platforms.overcast})\n`;
  }
  if (config.platforms.pocketCasts) {
    markdown += `- [Pocket Casts](${config.platforms.pocketCasts})\n`;
  }

  markdown += `\n## RSS Feed\n\n`;
  markdown += `Direct RSS feed access: ${config.rssFeed}\n\n`;

  markdown += generateDeveloperResourcesSection(show, config, siteUrl);

  markdown += `## Complete Episode List\n\n`;
  markdown += `For a complete list of all episodes with descriptions, see [Episodes Index](${baseUrl}/episodes-index.html.md).\n`;

  return markdown;
}

/**
 * Generate about page markdown content
 */
export function generateAboutMarkdown(
  show: Show,
  config: StarpodConfig
): string {
  let markdown = `# About ${show.title}\n\n`;
  markdown += `${config.description}\n\n`;

  markdown += `## Meet the Hosts\n\n`;
  for (const host of config.hosts) {
    markdown += `### ${host.name}\n\n`;
    markdown += `${host.bio}\n\n`;
    if (host.website || host.github || host.twitter) {
      if (host.twitter) markdown += `- Twitter: ${host.twitter}\n`;
      if (host.github) markdown += `- GitHub: ${host.github}\n`;
      if (host.website) markdown += `- Website: ${host.website}\n`;
      markdown += `\n`;
    }
  }

  markdown += `## Listen to the Show\n\n`;
  if (config.platforms.apple) {
    markdown += `- [Apple Podcasts](${config.platforms.apple})\n`;
  }
  if (config.platforms.spotify) {
    markdown += `- [Spotify](${config.platforms.spotify})\n`;
  }
  if (config.platforms.youtube) {
    markdown += `- [YouTube](${config.platforms.youtube})\n`;
  }
  if (config.platforms.overcast) {
    markdown += `- [Overcast](${config.platforms.overcast})\n`;
  }
  if (config.platforms.pocketCasts) {
    markdown += `- [Pocket Casts](${config.platforms.pocketCasts})\n`;
  }

  return markdown;
}

/**
 * Generate homepage markdown content, served at /index.html.md and via
 * `Accept: text/markdown` negotiation on /.
 */
export function generateHomeMarkdown(
  show: Show,
  recentEpisodes: Episode[],
  config: StarpodConfig,
  siteUrl?: URL
): string {
  const baseUrl = siteUrl?.origin || '';
  const hostNames = config.hosts.map((h) => h.name).join(', ');

  let markdown = `# ${show.title}\n\n`;
  markdown += `> ${config.blurb}\n\n`;
  markdown += `${config.description}\n\n`;
  markdown += `Hosted by: ${hostNames}\n\n`;

  if (recentEpisodes.length > 0) {
    markdown += `## Latest Episodes\n\n`;
    for (const episode of recentEpisodes) {
      const episodeUrl = `${baseUrl}/${episode.episodeSlug}.html.md`;
      markdown += `- [${episode.title}](${episodeUrl}) - ${formatDate(episode.published)}\n`;
    }
    markdown += `\n`;
  }

  markdown += `## Explore\n\n`;
  markdown += `- [About the Show](${baseUrl}/about.html.md)\n`;
  markdown += `- [Episodes Index](${baseUrl}/episodes-index.html.md): Every episode with descriptions\n`;
  markdown += `- [Contact](${baseUrl}/contact.html.md)\n`;
  markdown += `- [Guide for AI Assistants](${baseUrl}/for-llms.html.md)\n`;
  markdown += `- [llms.txt](${baseUrl}/llms.txt)\n`;
  markdown += `- [OpenAPI Specification](${baseUrl}/openapi.json)\n\n`;

  markdown += `## Listen\n\n`;
  if (config.platforms.apple) {
    markdown += `- [Apple Podcasts](${config.platforms.apple})\n`;
  }
  if (config.platforms.spotify) {
    markdown += `- [Spotify](${config.platforms.spotify})\n`;
  }
  if (config.platforms.youtube) {
    markdown += `- [YouTube](${config.platforms.youtube})\n`;
  }
  if (config.platforms.overcast) {
    markdown += `- [Overcast](${config.platforms.overcast})\n`;
  }
  if (config.platforms.pocketCasts) {
    markdown += `- [Pocket Casts](${config.platforms.pocketCasts})\n`;
  }
  markdown += `- [RSS Feed](${config.rssFeed})\n`;

  return markdown;
}

/**
 * Generate contact page markdown content, served at /contact.html.md and via
 * `Accept: text/markdown` negotiation on /contact.
 */
export function generateContactMarkdown(
  show: Show,
  config: StarpodConfig,
  siteUrl?: URL
): string {
  const baseUrl = siteUrl?.origin || '';

  let markdown = `# Contact ${show.title}\n\n`;
  markdown += `Have a question, a topic suggestion, or feedback for the show? `;
  markdown += `The fastest way to reach us is the contact form at [${baseUrl}/contact](${baseUrl}/contact). `;
  markdown += `Messages go straight to the hosts and we read every one.\n\n`;

  markdown += `Programmatic access: send a POST request to \`${baseUrl}/api/contact\` `;
  markdown += `with form fields \`name\`, \`email\`, and \`message\` `;
  markdown += `(see the [OpenAPI specification](${baseUrl}/openapi.json) for details).\n\n`;

  markdown += `## Reach the Hosts Directly\n\n`;
  for (const host of config.hosts) {
    markdown += `### ${host.name}\n\n`;
    if (host.twitter) markdown += `- Twitter: ${host.twitter}\n`;
    if (host.github) markdown += `- GitHub: ${host.github}\n`;
    if (host.website) markdown += `- Website: ${host.website}\n`;
    markdown += `\n`;
  }

  markdown += `## Follow the Show\n\n`;
  if (config.platforms.apple) {
    markdown += `- [Apple Podcasts](${config.platforms.apple})\n`;
  }
  if (config.platforms.spotify) {
    markdown += `- [Spotify](${config.platforms.spotify})\n`;
  }
  if (config.platforms.youtube) {
    markdown += `- [YouTube](${config.platforms.youtube})\n`;
  }
  if (config.platforms.overcast) {
    markdown += `- [Overcast](${config.platforms.overcast})\n`;
  }
  if (config.platforms.pocketCasts) {
    markdown += `- [Pocket Casts](${config.platforms.pocketCasts})\n`;
  }

  return markdown;
}

/**
 * Generate llms-full.txt: the llms.txt header, then every episode's markdown
 * twin, in the feed's order, without its transcript, which is linked
 * instead.
 */
export function generateLlmsFullTxt(
  show: Show,
  episodes: Episode[],
  config: StarpodConfig,
  transcriptSlugs: Set<string>,
  siteUrl?: URL,
  guestsBySlug = new Map<string, Array<string>>(),
  pages: Array<ListedPage> = []
): string {
  const baseUrl = siteUrl?.origin || '';

  let content = `${generateLlmsTxt(show, [], config, siteUrl, pages)}\n`;

  for (const episode of episodes) {
    const markdown = generateEpisodeMarkdown(
      episode,
      show,
      config,
      undefined,
      guestsBySlug.get(episode.episodeSlug)
    );
    content += `---\n\n${markdown.slice(0, markdown.lastIndexOf('## Transcript'))}`;
    content += transcriptSlugs.has(episode.episodeSlug)
      ? `## Transcript\n\n[Full transcript](${baseUrl}/${episode.episodeSlug}.html.md)\n\n`
      : `## Transcript\n\nTranscript not available for this episode.\n\n`;
  }

  return content;
}
