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

import { decodeEntities } from './entities';
import { parseFeed, type FeedChapters, type FeedPerson, type FeedVideo } from './feed';
import { supportLink } from './funding';
import { once } from './once';
import { optimizeImage, optimizeImageSet } from './optimize-episode-image';
import type { Funding, StarpodConfig, StarpodShow } from '../utils/config';
import { dasherize } from '../utils/dasherize';
import { RESERVED } from '../utils/pages';
import { truncate } from '../utils/truncate';

// The deadline covers the whole request, body included, so a server that
// stalls fails the build instead of hanging it. Every page needs the feed, so
// it gets longer than the optional transcripts' 10s.
const FEED_TIMEOUT_MS = 30_000;

async function fetchFeedXml(url: string) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(FEED_TIMEOUT_MS)
    });
    if (!response.ok) {
      throw new Error(
        `[starpod] Fetching the feed ${url} failed: ${response.status}`
      );
    }
    return await response.text();
  } catch (error) {
    // An abort is a DOMException, which isn't an Error in every runtime.
    if ((error as { name?: unknown } | null)?.name === 'TimeoutError') {
      throw new Error(
        `[starpod] Fetching the feed ${url} timed out after ${FEED_TIMEOUT_MS / 1000}s`,
        { cause: error }
      );
    }
    throw error;
  }
}

const readFeed = once(async (url: string) => parseFeed(await fetchFeedXml(url)));

// Inside Astro (dev, build, vitest) the config comes from the integration's
// virtual module. Standalone scripts (e.g. `db/seed.ts` under tsx) have no
// Vite, so they must pass their config explicitly and the dynamic import is
// never reached.
async function resolveConfig(config?: StarpodConfig): Promise<StarpodShow> {
  return config ?? (await import('virtual:starpod/config')).default;
}

export interface Show {
  title: string;
  description: string;
  image: string;
  /** The show's artwork at the widths its slots in the shell can need. */
  imageSrcset?: string;
  link: string;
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
  season?: number;
  /** The show's trailer: played from the home page, never in the archive. */
  trailer?: true;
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

// A single `<podcast:transcript>` entry from the RSS feed.
const TranscriptSchema = object({
  url: string(),
  type: optional(string()),
  language: optional(string()),
  rel: optional(string())
});

// A feed may list zero, one, or several transcripts per episode. Prefer a JSON
// transcript (Flightcast's format), then VTT, then whatever comes first.
function pickTranscript(
  transcript:
    | { url: string; type?: string }
    | Array<{ url: string; type?: string }>
    | undefined
) {
  if (!transcript) {
    return undefined;
  }

  const list = Array.isArray(transcript) ? transcript : [transcript];

  return (
    list.find((t) => t.type?.toLowerCase().includes('json')) ??
    list.find((t) => t.type?.toLowerCase().includes('vtt')) ??
    list[0]
  );
}

// An `<itunes:duration>` is seconds or a clock time (`HH:MM:SS` or `MM:SS`).
function toSeconds(duration: number | string): number {
  const seconds =
    typeof duration === 'number'
      ? duration
      : duration
          .split(':')
          .reduce((total, part) => total * 60 + Number(part), 0);
  return Number.isFinite(seconds) ? seconds : 0;
}

// fast-xml-parser turns all-digit text into a number.
const Text = pipe(
  union([string(), number()]),
  transform((text) => `${text}`)
);

/** The show as the feed has it, its artwork not optimized. */
export async function readShow(config?: StarpodConfig): Promise<Show> {
  const { funding, rssFeed } = await resolveConfig(config);
  const feed = await readFeed(rssFeed);
  const { title, description, image, link } = feed;
  return {
    title,
    description,
    image,
    link,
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
  showInfo.image = art?.src as string;
  showInfo.imageSrcset = art?.srcset;
  return showInfo;
});

const getFeedItems = once(async (config?: StarpodConfig) => {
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
        title: pipe(Text, transform(decodeEntities)),
        // Absent without a pubDate, NaN when it doesn't parse.
        published: optional(union([number(), nan()])),
        description: optional(Text),
        itunes_summary: optional(Text),
        content_encoded: optional(string()),
        podcast_transcript: optional(
          union([TranscriptSchema, array(TranscriptSchema)])
        ),
        itunes_duration: optional(
          pipe(union([number(), string()]), transform(toSeconds)),
          0
        ),
        itunes_episode: optional(number()),
        itunes_episodeType: optional(string(), 'full'),
        itunes_season: optional(pipe(string(), transform(Number))),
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
  const { items } = parse(FeedSchema, await readFeed(rssFeed));

  const playable = items.filter(({ enclosures, title }) => {
    if (!enclosures.length) {
      console.warn(`[starpod] Left out "${title}": the feed gives no file to play.`);
    }
    return enclosures.length > 0;
  });
  const episodes: Array<Episode> = await Promise.all(
    playable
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
          published,
          podcast_transcript,
          itunes_duration,
          itunes_episode,
          itunes_episodeType,
          itunes_season,
          itunes_image
        }) => {
          const episodeNumber =
            itunes_episodeType === 'bonus' ? 'Bonus' : itunes_episode?.toString();
          const episodeSlug = dasherize(title);
          const description =
            feedDescription ?? itunes_summary ?? content_encoded ?? '';
          const episodeContent = content_encoded || description;
          const transcript = pickTranscript(podcast_transcript);
          const audioEnclosure =
            enclosures.find((enclosure) =>
              enclosure.type?.toLowerCase().startsWith('audio/')
            ) ?? enclosures[0];

          return {
            id: guid ?? audioEnclosure.url,
            title,
            content: episodeContent,
            description: truncate(htmlToText(description), 260),
            duration: itunes_duration,
            episodeImage: itunes_image?.href,
            episodeNumber,
            episodeSlug,
            episodeThumbnail: await optimizeImage(itunes_image?.href),
            ...(Number.isInteger(itunes_season) && itunes_season! > 0
              ? { season: itunes_season }
              : {}),
            ...(itunes_episodeType === 'trailer' ? { trailer: true as const } : {}),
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

  return ownSlugs(episodes);
});

/**
 * Give each episode a slug of its own. Where a title repeats, the last in the
 * feed, usually the oldest, keeps the plain slug, so that a rerun never moves
 * a link already shared; the others add their number. So does a title that is
 * a page of Starpod's own, such as "Contact".
 */
export function ownSlugs<
  T extends Pick<Episode, 'episodeNumber' | 'episodeSlug' | 'trailer'>
>(episodes: Array<T>): Array<T> {
  // A trailer has no page.
  const plain = new Set(
    episodes.filter(({ trailer }) => !trailer).map(({ episodeSlug }) => episodeSlug)
  );
  const taken = new Set(RESERVED);
  const free = (slug: string) => !taken.has(slug) && !plain.has(slug);
  return episodes
    .toReversed()
    .map((episode) => {
      let slug = episode.episodeSlug;
      if (episode.trailer) {
        return episode;
      }
      if (taken.has(slug)) {
        const numbered = `${slug}-${episode.episodeNumber?.toLowerCase() ?? 2}`;
        let count = 2;
        slug = numbered;
        while (!free(slug)) {
          slug = `${episode.episodeSlug}-${++count}`;
        }
      }
      taken.add(slug);
      return { ...episode, episodeSlug: slug };
    })
    .reverse();
}

export const getAllEpisodes = once(async (config?: StarpodConfig) =>
  (await getFeedItems(config)).filter((episode) => !episode.trailer)
);

/** The newest trailer in the feed, if it has one. */
export async function getTrailer(config?: StarpodConfig): Promise<Episode | undefined> {
  return (await getFeedItems(config))
    .filter((episode) => episode.trailer)
    .sort((a, b) => b.published - a.published)[0];
}
