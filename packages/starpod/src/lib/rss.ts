import { htmlToText } from 'html-to-text';
import {
  array,
  nan,
  number,
  object,
  optional,
  parse,
  pipe,
  string,
  transform,
  union
} from 'valibot';

import { episodeNumber, episodeSlugs, playable } from './episode-slugs';
import { decodeEntities } from './entities';
import { parseFeed, type FeedChapters, type FeedPerson, type FeedVideo } from './feed';
import { supportLink } from './funding';
import { once } from './once';
import { optimizeImage, optimizeImageSet } from './optimize-episode-image';
import { sanitizeNotes } from './sanitize-notes';
import type { Funding, StarpodConfig, StarpodShow } from '../utils/config';
import { reason } from '../utils/reason';
import { reservedPaths } from '../utils/reserved-paths';
import { truncate } from '../utils/truncate';

// The deadline covers the whole request, body included, so a server that
// stalls fails the build instead of hanging it. Every page needs the feed, so
// it gets longer than the optional transcripts' 10s.
const FEED_TIMEOUT_MS = 30_000;

/**
 * Whether a feed opens and never closes. The parser would read what there is
 * of it, and the site would lose every episode after the cut.
 */
const isCutOff = (xml: string) =>
  /<(?:channel|feed)(?=[\s>])(?![^>]*\/>)/.test(xml) && !/<\/(?:channel|feed)\s*>/.test(xml);

export async function fetchFeedXml(url: string) {
  let status: number;
  let xml: string | undefined;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS)
    });
    if (response.ok) {
      xml = await response.text();
    }
    status = response.status;
  } catch (error) {
    // An abort is a DOMException, which isn't an Error in every runtime.
    const timedOut = (error as { name?: unknown } | null)?.name === 'TimeoutError';
    throw new Error(
      timedOut
        ? `[starpod] Fetching the feed ${url} timed out after ${FEED_TIMEOUT_MS / 1000}s.\nYour podcast host is slow or down. Try again in a few minutes.`
        : `[starpod] The feed ${url} could not be reached: ${reason(error)}.\nCheck rssFeed in starpod.config.ts for a typo, and your internet connection, then try again.`,
      { cause: error }
    );
  }
  if (xml !== undefined) {
    if (isCutOff(xml)) {
      throw new Error(
        `[starpod] The feed ${url} stops partway, so the site would be missing episodes.\nBuild again. If it keeps happening, ask your podcast host why the feed is incomplete.`
      );
    }
    return xml;
  }
  throw new Error(
    `[starpod] Fetching the feed ${url} failed: ${status}.\n` +
      (status === 404 || status === 410
        ? "There is no feed at that address. Copy your show's RSS address from your podcast host into rssFeed in starpod.config.ts."
        : 'The podcast host did not send the feed. Try again later; if it keeps failing, open the address in a browser and ask your podcast host about it.')
  );
}

const readFeed = once(async (url: string) => {
  const xml = await fetchFeedXml(url);
  try {
    return parseFeed(xml);
  } catch (error) {
    throw new Error(
      `[starpod] What ${url} sent could not be read as a podcast feed: ${reason(error).replace('[starpod] ', '')}\nSet rssFeed in starpod.config.ts to the RSS address from your podcast host, not your show's web page.`,
      { cause: error }
    );
  }
});

// Inside Astro (dev, build, vitest) the config comes from the integration's
// virtual module. Standalone scripts (e.g. `db/seed.ts` under tsx) have no
// Vite, so they must pass their config explicitly and the dynamic import is
// never reached.
async function resolveConfig(config?: StarpodConfig): Promise<StarpodShow> {
  return config ?? (await import('virtual:starpod/config')).default;
}

/** The config's `collections`, found the same way. */
export async function resolveCollections(config?: StarpodConfig) {
  const { collections } = config ?? (await import('virtual:starpod/config'));
  return collections ?? [];
}

export interface Show {
  title: string;
  description: string;
  /** Its artwork; absent when the feed names none. */
  image?: string;
  /** The show's artwork at the widths its slots in the shell can need. */
  imageSrcset?: string;
  link: string;
  /** The feed's `<language>`, a BCP 47 tag, when it gives one. */
  language?: string;
  /** The feed's iTunes categories, a subcategory under its parent. */
  categories?: Array<string>;
  /** Where listeners can support the show (src/lib/funding.ts). */
  funding?: Required<Funding>;
}

export interface Episode {
  id: string;
  title: string;
  published: number;
  // The feed gave no readable date, so `published` is a stand-in: the build
  // time for a missing pubDate, 0 for one that doesn't parse.
  undated?: true;
  description: string;
  duration: number;
  content: string;
  episodeImage?: string;
  /** Digits, or "Bonus"; absent when the feed doesn't number the episode. */
  episodeNumber?: string;
  episodeSlug: string;
  episodeThumbnail?: string;
  audio: {
    src: string;
    type: string;
  };
  // The episode's video stream, from a `<podcast:alternateEnclosure>` with a
  // video or HLS type. When present the site leads with video and offers a
  // switch to audio.
  video?: FeedVideo;
  // The episode's hosts and guests from its `<podcast:person>` tags, when the
  // feed names them (src/lib/people.ts prefers the cast source's).
  people?: Array<FeedPerson>;
  // The chapters the feed gives, for src/lib/chapters.ts to read.
  chapters?: FeedChapters;
  // A transcript referenced by the feed's `<podcast:transcript>` tag, if any.
  // Used as a fallback when no explicit markdown transcript is provided for the
  // episode.
  transcriptUrl?: string;
  transcriptType?: string;
}

const TranscriptSchema = object({
  url: string(),
  type: optional(string()),
  language: optional(string()),
  rel: optional(string())
});

// A feed may list zero, one, or several transcripts per episode. Prefer a JSON
// transcript (Flightcast's format), then captions, then whatever comes first.
// HTML gets no preference over plain text: it may be a page about the episode.
const TRANSCRIPT_TYPES = [/json/i, /vtt/i, /srt|subrip/i];

/** The best of an episode's transcripts in the show's language, else in the first one's. */
function pickTranscript(
  transcripts: Array<{ url: string; type?: string; language?: string }>,
  showLanguage?: string
) {
  // "en" of "en-US". One that names no language is in the show's.
  const spoken = (language = showLanguage) => language?.toLowerCase().split(/[-_]/)[0];
  const first =
    (showLanguage && transcripts.find(({ language }) => spoken(language) === spoken())) ||
    transcripts[0];
  const understood = transcripts.filter(
    ({ language }) => spoken(language) === spoken(first.language)
  );
  for (const type of TRANSCRIPT_TYPES) {
    const found = understood.find((transcript) => type.test(transcript.type ?? ''));
    if (found) {
      return found;
    }
  }
  return first;
}

// A card or a search result has no room for a link's address after its text.
const WORDS_ONLY = {
  selectors: [
    { selector: 'a', options: { ignoreHref: true } },
    { selector: 'img', format: 'skip' }
  ]
};

/** The words of the first that has any: one may be only an image. */
function firstWords(...sources: Array<string | undefined>): string {
  for (const html of sources) {
    const words = html && htmlToText(html, WORDS_ONLY);
    if (words) {
      return words;
    }
  }
  return '';
}

// An `<itunes:duration>` is seconds or a clock time (`HH:MM:SS` or `MM:SS`).
function toSeconds(duration: string): number {
  const seconds = duration
    .split(':')
    .reduce((total, part) => total * 60 + Number(part), 0);
  return Number.isFinite(seconds) ? seconds : 0;
}

/** The show as the feed has it, its artwork not optimized. */
export async function readShow(config?: StarpodConfig): Promise<Show> {
  const { funding, rssFeed } = await resolveConfig(config);
  const feed = await readFeed(rssFeed);
  const { categories, description, image, language, link, title } = feed;
  return {
    title,
    description,
    image: image || undefined,
    link,
    language,
    categories,
    funding: supportLink(feed.funding, funding)
  };
}

export const getShowInfo = once(async (config?: StarpodConfig) => {
  const onDemand = config
    ? null
    : (await import('virtual:starpod/on-demand')).default;
  const showInfo = onDemand ? { ...onDemand.show } : await readShow(config);
  const art = await optimizeImageSet(showInfo.image, {
    height: 640,
    width: 640,
    widths: [160, 320, 640]
  });
  showInfo.image = art?.src;
  showInfo.imageSrcset = art?.srcset;
  return showInfo;
});

export const getAllEpisodes = once(async (config?: StarpodConfig) => {
  let FeedSchema = object({
    items: array(
      object({
        guid: optional(string()),
        video: optional(object({ src: string(), type: string() })),
        people: optional(
          array(
            object({
              name: string(),
              role: string(),
              img: optional(string()),
              href: optional(string())
            })
          )
        ),
        chapters: optional(
          object({
            url: optional(string()),
            inline: optional(
              array(
                object({
                  start: number(),
                  title: string(),
                  url: optional(string())
                })
              )
            )
          })
        ),
        title: pipe(string(), transform(decodeEntities)),
        // Absent without a pubDate, NaN when it doesn't parse.
        published: optional(union([number(), nan()])),
        description: optional(string()),
        itunes_summary: optional(string()),
        content_encoded: optional(string()),
        podcast_transcript: array(TranscriptSchema),
        itunes_duration: optional(pipe(string(), transform(toSeconds)), '0'),
        itunes_episode: optional(number()),
        itunes_episodeType: optional(string(), 'full'),
        itunes_image: optional(object({ href: optional(string()) })),
        // A feed may list several enclosures (e.g. the audio file plus a
        // generated cover image); the image enclosure has no `type`.
        enclosures: array(
          object({
            url: string(),
            type: optional(string())
          })
        )
      })
    )
  });

  const { rssFeed } = await resolveConfig(config);
  const feed = await readFeed(rssFeed);
  const { items } = parse(FeedSchema, feed);

  const slugs = episodeSlugs(items, reservedPaths(await resolveCollections(config)));
  for (const { enclosures, itunes_episodeType, title } of items) {
    if (itunes_episodeType !== 'trailer' && !playable(enclosures).length) {
      console.warn(`[starpod] Left out "${title}": the feed gives no file to play.`);
    }
  }
  const episodes: Array<Episode> = await Promise.all(
    items
      .flatMap((item, index) => {
        const episodeSlug = slugs[index];
        return episodeSlug === undefined
          ? []
          : { ...item, enclosures: playable(item.enclosures), episodeSlug };
      })
      .map(
        async ({
          description: feedDescription,
          itunes_summary,
          content_encoded,
          guid,
          video,
          people,
          chapters,
          title,
          enclosures,
          episodeSlug,
          published,
          podcast_transcript,
          itunes_duration,
          itunes_episode,
          itunes_episodeType,
          itunes_image
        }) => {
          // Safe here, once, for every page and file made from it.
          const episodeContent = sanitizeNotes(
            content_encoded || feedDescription || itunes_summary || ''
          );
          const transcript = pickTranscript(podcast_transcript, feed.language);
          const audioEnclosure =
            enclosures.find((enclosure) =>
              enclosure.type?.toLowerCase().startsWith('audio/')
            ) ?? enclosures[0];

          return {
            id: guid ?? audioEnclosure.url,
            title,
            content: episodeContent,
            description: truncate(
              firstWords(feedDescription, itunes_summary, content_encoded),
              260
            ),
            duration: itunes_duration,
            episodeImage: itunes_image?.href,
            episodeNumber: episodeNumber({ itunes_episode, itunes_episodeType }),
            episodeSlug,
            episodeThumbnail: await optimizeImage(itunes_image?.href),
            published: Number.isNaN(published) ? 0 : (published ?? Date.now()),
            ...(published === undefined || Number.isNaN(published)
              ? { undated: true as const }
              : {}),
            transcriptUrl: transcript?.url,
            transcriptType: transcript?.type,
            audio: {
              src: audioEnclosure.url,
              type: audioEnclosure.type ?? 'audio/mpeg'
            },
            video,
            people,
            chapters
          };
        }
      )
  );

  return episodes;
});
