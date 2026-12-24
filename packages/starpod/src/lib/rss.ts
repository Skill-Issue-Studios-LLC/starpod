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
import { parseFeed, type FeedPerson, type FeedVideo } from './feed';
import { optimizeImage, optimizeImageSet } from './optimize-episode-image';
import type { StarpodConfig } from '../utils/config';
import { dasherize } from '../utils/dasherize';
import { truncate } from '../utils/truncate';

// Shares one load among every caller in the process, concurrent ones
// included. A failed load is forgotten so the next call tries again.
function once<Args extends Array<unknown>, T>(
  load: (...args: Args) => Promise<T>
): (...args: Args) => Promise<T> {
  let pending: Promise<T> | undefined;
  return (...args) => {
    if (!pending) {
      pending = load(...args);
      pending.catch(() => (pending = undefined));
    }
    return pending;
  };
}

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
async function resolveRssFeed(config?: StarpodConfig): Promise<string> {
  if (config) {
    return config.rssFeed;
  }
  const { default: starpodConfig } = await import('virtual:starpod/config');
  return starpodConfig.rssFeed;
}

export interface Show {
  title: string;
  description: string;
  image: string;
  /** The show's artwork at the widths its slots in the shell can need. */
  imageSrcset?: string;
  link: string;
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
  const { title, description, image, link } = (await readFeed(
    await resolveRssFeed(config)
  )) as Show;
  return { title, description, image, link };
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

  const feedUrl = await resolveRssFeed(config);
  const { items } = parse(FeedSchema, await readFeed(feedUrl));

  const slugs = episodeSlugs(items);
  const episodes: Array<Episode> = await Promise.all(
    items
      .flatMap((item, index) => {
        const enclosures = playable(item.enclosures);
        if (!enclosures.length) {
          console.warn(`[starpod] Left out "${item.title}": the feed gives no file to play.`);
          return [];
        }
        // A trailer has no page, so no slug of its own.
        return { ...item, enclosures, episodeSlug: slugs[index] ?? dasherize(item.title) };
      })
      .map(
        async ({
          description: feedDescription,
          itunes_summary,
          content_encoded,
          guid,
          video,
          people,
          title,
          enclosures,
          episodeSlug,
          published,
          podcast_transcript,
          itunes_duration,
          itunes_episode,
          itunes_episodeType,
          itunes_season,
          itunes_image
        }) => {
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
            episodeNumber: episodeNumber({ itunes_episode, itunes_episodeType }),
            episodeSlug,
            // Only the trailer on offer needs one: getTrailer makes it.
            episodeThumbnail:
              itunes_episodeType === 'trailer' ? undefined : await optimizeImage(itunes_image?.href),
            // Past the safe integers, it wouldn't survive the archive's address.
            ...(Number.isSafeInteger(itunes_season) && itunes_season! > 0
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
            people
          };
        }
      )
  );

  return episodes;
});

export const getAllEpisodes = once(async (config?: StarpodConfig) =>
  (await getFeedItems(config)).filter((episode) => !episode.trailer)
);

/** The newest trailer in the feed, if it has one. */
export async function getTrailer(config?: StarpodConfig): Promise<Episode | undefined> {
  const items = await getFeedItems(config);
  const [trailer] = items.filter((item) => item.trailer).sort((a, b) => b.published - a.published);
  if (!trailer) return undefined;
  // The player tells episodes apart by id, so one that a feed gives to an
  // episode as well would share its place and its turn in Up next.
  const shared = items.some(({ id, trailer: isTrailer }) => !isTrailer && id === trailer.id);
  return {
    ...trailer,
    id: shared ? `trailer:${trailer.id}` : trailer.id,
    episodeThumbnail: await optimizeImage(trailer.episodeImage)
  };
}
