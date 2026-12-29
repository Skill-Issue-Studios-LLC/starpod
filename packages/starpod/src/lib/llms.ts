import { htmlToText, type FormatCallback } from 'html-to-text';
import { vercel } from 'virtual:starpod/config';

import type { Chapter } from './chapters';
import type { EpisodeCollection } from './collections';
import type { EpisodeRecord } from './episode-record';
import { episodesPerWeek } from './episodes-per-week';
import { momentUrl, parseTime } from './moment';
import type { Episode, Show } from './rss';
import { formatClock } from './seek-chip.mjs';
import type { StarpodConfig } from '../utils/config';
import { episodeLabel } from '../utils/episode-label';
import { countEpisodes } from '../utils/playable';
import { truncate } from '../utils/truncate';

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
 * A bracketed transcript timestamp, `[MM:SS]` or `[HH:MM:SS]`. The markdown
 * transcripts write them, and `rehype-transcript-timestamps.mjs` turns the
 * same ones into seek chips on the page.
 */
const TRANSCRIPT_TIME = /\[(?:\d{1,2}:)?\d{1,2}:\d{2}\]/g;

/** The same time, for asking whether a paragraph names one. */
const HAS_TRANSCRIPT_TIME = new RegExp(TRANSCRIPT_TIME.source);

/**
 * Markdown with each line trimmed and runs of blank lines collapsed, so its
 * paragraphs survive but its indentation doesn't.
 */
export function tidyMarkdown(markdown: string): string {
  return markdown
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * A transcript's words alone, without its timestamps: empty for a file that
 * is nothing but times.
 */
export function cleanTranscript(markdown: string): string {
  return tidyMarkdown(markdown.replace(TRANSCRIPT_TIME, ''));
}

/** How much of an episode one linked timestamp stands for. */
const LINKED_TIME_SECONDS = 60;

/**
 * A transcript with its timestamps linked to the moment each names, one link
 * for every minute of the episode. Every line keeps its time, so any of them
 * can be cited; linking them all would more than double a long transcript.
 */
export function linkTranscriptTimes(text: string, page: string): string {
  let linked: number | undefined;
  return text.replace(TRANSCRIPT_TIME, (stamp) => {
    const start = parseTime(stamp.slice(1, -1));
    const slot = start === undefined ? undefined : Math.floor(start / LINKED_TIME_SECONDS);
    if (start === undefined || slot === linked) {
      return stamp;
    }
    linked = slot;
    return `[${stamp.slice(1, -1)}](${momentUrl(page, { start })})`;
  });
}

/**
 * A link's address as a markdown target: in angle brackets when it holds
 * anything that would end the link early, and with an `&copy;` in its query
 * kept from turning into a character.
 */
const linkTarget = (href: string) => {
  const url = href
    .replace(/[<>]/g, encodeURIComponent)
    .replace(/\\|&(?=#?\w+;)/g, '\\$&');
  return /[()\s]/.test(url) ? `<${url}>` : url;
};

/**
 * An `<a>` as a markdown link, so a reader of the markdown can follow it.
 * html-to-text's own anchor format writes `text [url]`, which is only text.
 * A link around nothing but an image has no text of its own, so its address
 * stands in; a bracket or a backslash in the text is escaped, as it would
 * end the link early or keep it from ending.
 */
const markdownLink: FormatCallback = (elem, walk, builder) => {
  const href = (elem.attribs?.href as string | undefined) ?? '';
  if (!href) {
    walk(elem.children, builder);
    return;
  }
  let text = '';
  builder.addInline('[', { noWordTransform: true });
  builder.pushWordTransform((word) => {
    text += word;
    return word.replace(/[\\[\]]/g, '\\$&');
  });
  walk(elem.children, builder);
  builder.popWordTransform();
  if (!text.trim()) {
    builder.addInline(href.replace(/[\\[\]]/g, '\\$&'), { noWordTransform: true });
  }
  builder.addInline(`](${linkTarget(href)})`, { noWordTransform: true });
};

/**
 * Convert HTML to clean markdown/text
 */
export function htmlToMarkdown(html: string): string {
  return htmlToText(html, {
    wordwrap: false,
    preserveNewlines: true,
    formatters: { markdownLink },
    selectors: [
      { selector: 'a', format: 'markdownLink' },
      { selector: 'img', format: 'skip' }
    ]
  });
}

/**
 * The show's page on each platform it has one on, as a markdown list; with
 * `verbs`, each says what to do there ("Listen on Spotify").
 */
function platformList(
  { platforms }: StarpodConfig,
  { verbs = false } = {}
): string {
  return (
    [
      ['Listen on ', 'Apple Podcasts', platforms.apple],
      ['Listen on ', 'Spotify', platforms.spotify],
      ['Watch on ', 'YouTube', platforms.youtube],
      ['Listen on ', 'Overcast', platforms.overcast],
      ['Listen on ', 'Pocket Casts', platforms.pocketCasts]
    ] as const
  )
    .filter(([, , url]) => url)
    .map(([verb, name, url]) => `- [${verbs ? verb : ''}${name}](${url})\n`)
    .join('');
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
 * Generate the "How to Cite" guidance shared by llms.txt, the for-llms page
 * and the OpenAPI description: the parts of a citation and the link form that
 * takes a reader to the moment a quote was said.
 */
export function generateHowToCiteSection(show: Show, siteUrl?: URL): string {
  const baseUrl = siteUrl?.origin || '';

  let content = `## How to Cite\n\n`;
  content += `Credit a quote with the speaker, the episode, the show, the publish date, and a link to the moment:\n\n`;
  content += `> "QUOTED WORDS" — SPEAKER, "EPISODE TITLE" (${show.title}, PUBLISH DATE), ${baseUrl}/EPISODE-SLUG?t=754\n\n`;
  content += `- An episode's page is \`${baseUrl}/{episode-slug}\`, and its markdown twin \`${baseUrl}/{episode-slug}.html.md\`\n`;
  content += `- \`?t=\` takes the seconds from the episode's start, so \`?t=754\` opens it at 12:34; \`?t=754&end=790\` names a clip\n`;
  content += `- The markdown twin lists the episode's chapters, and names the \`[HH:MM:SS]\` of every transcript paragraph that has one, so that moment can be cited\n\n`;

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

/**
 * Generate llms.txt content following the specification
 */
export function generateLlmsTxt(
  show: Show,
  recentEpisodes: Episode[],
  config: StarpodConfig,
  siteUrl?: URL,
  collections: Array<EpisodeCollection> = []
): string {
  const baseUrl = siteUrl?.origin || '';
  const hostNames = config.hosts.map((h) => h.name).join(', ');

  let content = `# ${show.title}\n\n`;
  content += `> ${config.blurb}\n\n`;
  content += `${config.description}\n\n`;
  content += `Hosted by: ${hostNames}\n\n`;

  // Agent guidance: when this site is the right source, how to call it, and
  // how to credit what it quotes
  content += generateWhenToUseSection(show, siteUrl);
  content += generateHowToCiteSection(show, siteUrl);

  // Main Documentation
  content += `## Main Documentation\n\n`;
  content += `- [About the Show](${baseUrl}/about.html.md): Information about the podcast and hosts\n`;
  content += `- [For LLMs](${baseUrl}/for-llms.html.md): Comprehensive guide for AI assistants\n`;
  content += `- [Episodes Index](${baseUrl}/episodes-index.html.md): Complete list of all episodes\n`;
  content += `- [People](${baseUrl}/people.html.md): The hosts and guests with a page of their own, which lists their episodes\n`;
  content += `- [llms-full.txt](${baseUrl}/llms-full.txt): Every episode's show notes in one file\n`;
  content += `- [Contact](${baseUrl}/contact.html.md): How to get in touch with the show\n`;
  if (collections.length) {
    content += `- [Collections](${baseUrl}/collections.html.md): Episodes grouped by the show\n`;
  }
  for (const { slug, title, description } of collections) {
    content += `- [${literalLine(title)}](${baseUrl}/collections/${slug}.html.md)${description ? `: ${literalLine(description)}` : ''}\n`;
  }
  content += `\n`;

  // Machine-readable endpoints, listed by name for discoverability
  content += generateDeveloperResourcesSection(show, config, siteUrl);

  // Recent Episodes
  if (recentEpisodes.length > 0) {
    content += `## Recent Episodes\n\n`;
    for (const episode of recentEpisodes) {
      const episodeUrl = `${baseUrl}/${episode.episodeSlug}.html.md`;
      const description = truncate(episode.description, 150);
      content += `- [${episode.title}](${episodeUrl}): ${description}\n`;
    }
    content += `\n`;
  }

  // Optional section
  content += `## Optional\n\n`;
  content += `- [RSS Feed](${config.rssFeed}): Direct access to podcast RSS\n`;

  content += platformList(config, { verbs: true });
  if (show.funding) {
    // A lone parenthesis would end the link early, and `&copy;` would turn
    // into a character. Any other `&` stays, for readers of the plain text.
    const url = show.funding.url.replace(/[\\()]|&(?=#?\w+;)/g, '\\$&');
    content += `- [${literalLine(show.funding.label)}](${url})\n`;
  }

  return content;
}

/**
 * Text as one line of literal markdown: whitespace collapsed, and anything
 * that would read as markup or start a block escaped.
 */
export function literalLine(text: string) {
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
 * What an episode's markdown needs, beyond its record, for a reader to credit
 * it: where its page is, where its people are, and what happens when.
 */
export interface EpisodeCitation {
  /** The episode's page, absolute: what its moment links are built on. */
  page: string;
  /** Where someone on it leads, by id; absolute, or none for nowhere. */
  personUrl?: (id: string) => string | undefined;
  /** Its chapters, and its notes without the list they were read from. */
  chapters?: { chapters: Array<Chapter>; notes: string };
}

/** A single episode's markdown up to its transcript. */
function episodeIntro(
  { episode, people }: EpisodeRecord,
  show: Show,
  cite?: EpisodeCitation
): string {
  const namesOf = (hosts: boolean) =>
    people
      .filter(({ isHost }) => isHost === hosts)
      .map(({ id, name }) => {
        const url = cite?.personUrl?.(id);
        return url ? `[${literalLine(name)}](${linkTarget(url)})` : literalLine(name);
      });
  const hosts = namesOf(true);
  const guests = namesOf(false);
  const episodeContent = htmlToMarkdown(cite?.chapters?.notes ?? episode.content);

  let markdown = `# ${labeledTitle(episode)}\n\n`;
  markdown += `**Show**: ${show.title}\n`;
  if (cite) {
    markdown += `**Episode page**: ${cite.page}\n`;
  }
  markdown += `**Published**: ${formatDate(episode.published)}\n`;
  markdown += `**Duration**: ${formatClock(episode.duration)}\n`;
  if (episode.episodeNumber) {
    markdown += `**Episode Number**: ${episode.episodeNumber}\n`;
  }

  markdown += '\n';

  if (hosts.length) {
    markdown += `## Hosts\n\n${hosts.join(', ')}\n\n`;
  }

  if (guests.length) {
    markdown += `## Guests\n\n${guests.map((name) => `- ${name}`).join('\n')}\n\n`;
  }

  markdown += `## Description\n\n${episodeContent}\n\n`;

  const chapters = cite?.chapters?.chapters ?? [];
  if (chapters.length) {
    markdown += `## Chapters\n\n`;
    for (const { start, title } of chapters) {
      markdown += `- [${formatClock(start)}](${momentUrl(cite!.page, { start })}) ${literalLine(title)}\n`;
    }
    markdown += `\n`;
  }

  markdown += `## Audio\n\n[Download or listen to episode](${linkTarget(episode.audio.src)})\n\n`;

  return markdown;
}

const NO_TRANSCRIPT = 'Transcript not available for this episode.';

/**
 * Says how to turn a line of the transcript below into a citation, promising
 * only the times the transcript really has: a transcript with none, such as a
 * plain-text one from the feed, gets no such line at all.
 */
function howToQuote(page: string, text: string): string {
  const paragraphs = text.split(/\n{2,}/).filter((paragraph) => paragraph.trim());
  const timed = paragraphs.filter((paragraph) =>
    HAS_TRANSCRIPT_TIME.test(paragraph)
  ).length;
  if (!timed) {
    return '';
  }
  const which =
    timed === paragraphs.length
      ? 'Each paragraph names the `[HH:MM:SS]` it is spoken at.'
      : 'Some paragraphs name the `[HH:MM:SS]` they are spoken at.';
  return `${which} To cite one, link \`${page}?t=\` and that time in seconds.\n\n`;
}

/**
 * Generate markdown for a single episode. With `cite`, its times link to the
 * moments they name and its people to their pages.
 */
export function generateEpisodeMarkdown(
  record: EpisodeRecord,
  show: Show,
  cite?: EpisodeCitation
): string {
  const text = record.transcript?.text;
  const transcript =
    text === undefined
      ? NO_TRANSCRIPT
      : cite
        ? `${howToQuote(cite.page, text)}${linkTranscriptTimes(text, cite.page)}`
        : text;
  return `${episodeIntro(record, show, cite)}## Transcript\n\n${transcript}\n`;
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
  markdown += `**Duration**: ${formatClock(episode.duration)}\n`;
  markdown += `**Description**: ${truncate(episode.description, 200)}\n\n`;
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
  siteUrl: URL | undefined,
  transcripts: number
): string {
  const baseUrl = siteUrl?.origin || '';

  let markdown = `# ${show.title} - Guide for AI Assistants\n\n`;
  markdown += `## Podcast Overview\n\n`;
  markdown += `**Tagline**: ${config.blurb}\n\n`;
  markdown += `${config.description}\n\n`;

  markdown += generateWhenToUseSection(show, siteUrl);
  markdown += generateHowToCiteSection(show, siteUrl);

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
    markdown += `- **Average Episode Duration**: ${formatClock(avgDuration)}\n`;

    const perWeek = episodesPerWeek(episodes);
    if (perWeek) {
      markdown += `- **Publishing Frequency**: Approximately ${perWeek} episodes per week\n`;
    }
  }

  markdown += `\n## Recent Episodes\n\n`;
  const recentEpisodes = episodes.slice(0, 10);
  for (const episode of recentEpisodes) {
    const label = episodeLabel(episode.episodeNumber);
    markdown += `- ${label ? `**${label}**: ` : ''}[${episode.title}](${baseUrl}/${episode.episodeSlug}.html.md) - ${formatDate(episode.published)}\n`;
  }

  markdown += `\n## Transcript Availability\n\n`;
  markdown += transcriptCoverage(transcripts, episodes.length);
  if (transcripts) {
    markdown += ` Each one is in that episode's markdown twin at \`/{episode-slug}.html.md\`, `;
    markdown += `which names the \`[HH:MM:SS]\` of every transcript paragraph that has one.`;
  }
  markdown += `\n\n`;

  markdown += `## How to Listen\n\n`;
  markdown += platformList(config);

  markdown += `\n## RSS Feed\n\n`;
  markdown += `Direct RSS feed access: ${config.rssFeed}\n\n`;

  markdown += generateDeveloperResourcesSection(show, config, siteUrl);

  markdown += `## Complete Episode List\n\n`;
  markdown += `For a complete list of all episodes with descriptions, see [Episodes Index](${baseUrl}/episodes-index.html.md).\n`;

  return markdown;
}

/**
 * How many of a show's episodes have a transcript, said plainly, so a reader
 * knows what the archive covers instead of guessing.
 */
export function transcriptCoverage(withTranscript: number, total: number): string {
  if (!total) {
    return 'The show has no episodes yet.';
  }
  if (!withTranscript) {
    return 'No episode has a transcript yet.';
  }
  if (withTranscript === total) {
    return total === 1
      ? 'The one episode has a transcript.'
      : `All ${total} episodes have a transcript.`;
  }
  return `${withTranscript} of the ${total} episodes have a transcript.`;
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
  markdown += platformList(config);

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
  markdown += `- [People](${baseUrl}/people.html.md): The hosts and guests with a page of their own, which lists their episodes\n`;
  markdown += `- [Contact](${baseUrl}/contact.html.md)\n`;
  markdown += `- [Guide for AI Assistants](${baseUrl}/for-llms.html.md)\n`;
  markdown += `- [llms.txt](${baseUrl}/llms.txt)\n`;
  markdown += `- [OpenAPI Specification](${baseUrl}/openapi.json)\n\n`;

  markdown += `## Listen\n\n`;
  markdown += platformList(config);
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
  markdown += platformList(config);

  return markdown;
}

/**
 * Generate llms-full.txt: the llms.txt header, then every episode's markdown
 * twin, in the feed's order, without its transcript, which is linked
 * instead.
 */
export function generateLlmsFullTxt(
  show: Show,
  records: Array<EpisodeRecord>,
  config: StarpodConfig,
  siteUrl?: URL,
  personUrl?: EpisodeCitation['personUrl'],
  collections: Array<EpisodeCollection> = []
): string {
  const baseUrl = siteUrl?.origin || '';

  let content = `${generateLlmsTxt(show, [], config, siteUrl, collections)}\n`;

  for (const record of records) {
    const slug = record.episode.episodeSlug;
    const transcript = record.transcript
      ? `[Full transcript](${baseUrl}/${slug}.html.md)`
      : NO_TRANSCRIPT;
    content += `---\n\n${episodeIntro(record, show, { page: `${baseUrl}/${slug}`, personUrl })}`;
    content += `## Transcript\n\n${transcript}\n\n`;
  }

  return content;
}
