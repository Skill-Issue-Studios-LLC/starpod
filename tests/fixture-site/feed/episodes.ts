/**
 * The fixture show: the one source for its feed (write-feed.ts writes
 * feed.xml and the transcripts from it), its cast file (../cast) and
 * the e2e specs, which name episodes, people and words through this module.
 */
import { dasherize } from '../../../packages/starpod/src/utils/dasherize';
import { ORIGINS } from './routes.mjs';

export { ORIGINS };

/** Artwork on the fixture's art host. */
const art = (file: string) => `${ORIGINS.art}/${file}`;

/** The one audio file every episode plays: five minutes of near silence. */
export const AUDIO = `${ORIGINS.media}/quiet-5min.mp3`;
export const AUDIO_BYTES = 300_429;

/** A timed line of speech; captions have no speaker. */
export interface Line {
  at: number;
  speaker: string;
  text: string;
}

export interface FeedPerson {
  name: string;
  role?: 'host' | 'guest';
  img?: string;
  href?: string;
}

/** A chapter as podcast:chapters' JSON has it. */
export interface JsonChapter {
  startTime: number;
  title: string;
  toc?: false;
  url?: string;
}

export interface FixtureEpisode {
  /** The item's guid. */
  guid: string;
  title: string;
  /** Absent for a bonus or trailer, or an episode the feed leaves unnumbered. */
  number?: number;
  type: 'full' | 'bonus' | 'trailer';
  /** ISO date. */
  published: string;
  /** Seconds, as itunes:duration. */
  duration: number;
  /** The item's description (HTML). */
  summary: string;
  /** content:encoded show notes (HTML). */
  notes?: string;
  /** itunes:image; without one the show's art stands in. */
  art?: string;
  /** The enclosure, when it isn't AUDIO as audio/mpeg with its length. */
  enclosure?: { url: string; type: string; length?: number };
  /** The description as escaped HTML rather than CDATA. */
  escapedSummary?: boolean;
  /** itunes:season. */
  season?: number;
  /** Leads with the HLS stream from podcast:alternateEnclosure. */
  video?: boolean;
  /**
   * A podcast:transcript in the feed, written from `lines` (or `raw`, as
   * is). `type: null` leaves the tag's type out; `served` names how its host
   * answers: under the wrong Content-Type, or not at all.
   */
  feedTranscript?: {
    format: 'json' | 'srt' | 'vtt';
    lines: Array<Line>;
    raw?: string;
    type?: null;
    served?: 'mislabeled' | 'missing';
  };
  /**
   * A markdown transcript in src/content/transcripts: `timed` turns open
   * with `[HH:MM:SS] **Speaker:**`; `speaker-first` turns open with
   * `**Speaker:** [MM:SS]`, which gives the page timestamps but no cues.
   */
  markdown?: { style: 'timed' | 'speaker-first'; lines: Array<Line> };
  /** podcast:person tags. */
  people?: Array<FeedPerson>;
  /**
   * Chapters in the feed: a podcast:chapters JSON file (`missing` when its
   * host has no such file), Podlove's psc:chapters in the item, or both.
   */
  feedChapters?: {
    json?: Array<JsonChapter> | 'missing';
    podlove?: Array<{ start: string; title: string; href?: string }>;
  };
  /**
   * How the item departs from a tidy one in the feed, for the same episode:
   * its duration as a clock time, its guid with no attributes or left out,
   * no itunes:episodeType, an itunes:summary in place of a description, or
   * its title's non-ASCII characters as numeric character references.
   */
  written?: {
    duration?: 'HH:MM:SS' | 'MM:SS';
    guid?: 'plain' | 'missing';
    episodeType?: 'missing';
    description?: 'summary-only';
    title?: 'numeric-entities';
  };
}

export interface Episode extends FixtureEpisode {
  slug: string;
  path: string;
}

/** The hosts, named alike in starpod.config.ts, the cast and the feed. */
export const hosts = {
  ada: { id: 'ada-host', name: 'AdaTheHost', speaksAs: 'Ada Lovelace' },
  grace: { id: 'grace-byte', name: 'Grace Byte', speaksAs: 'Grace Byte' }
};

/** Guests, from the cast file. */
export const guests = {
  /** On three episodes, the first guest alphabetically wherever they are. */
  casey: { id: 'caseyarcher', name: 'Casey Archer' },
  devon: { id: 'devonray', name: 'Devon Ray' },
  /** On one episode. */
  priya: { id: 'priyanewcomer', name: 'Priya Newcomer' },
  /** Hosts one episode as a guest host. */
  jordan: { id: 'jordankeller', name: 'Jordan Keller' },
  /** Shares Ada's transcript surname, so must not light her lines. */
  tess: { id: 'tesslovelace', name: 'Tess Lovelace' },
  sam: { id: 'samseeded', name: 'Sam Seeded' },
  robin: { id: 'robinrow', name: 'Robin Row' }
};

export const sponsor = {
  id: 'acme-fixtures',
  name: 'Acme Fixtures',
  img: 'acme-fixtures.svg',
  url: 'https://example.com/acme'
};

/** A sponsor whose logo is an image URL rather than a file in src/img/sponsors. */
export const urlLogoSponsor = {
  id: 'plum-press',
  name: 'Plum Press',
  img: art('episode-plum.png'),
  url: 'https://example.com/plum'
};

/** The split episode's own link for the sponsor. */
export const sponsorEpisodeUrl = 'https://example.com/acme?ep=split';

const day = (date: string) => `${date}T12:00:00Z`;

const MADE_UP =
  'Every word of this conversation is made up, and the audio under it is silent, so nothing here belongs to anyone.';

/** Words only the feed's copy of a transcript says. */
export const FEED_ONLY_WORDS = 'These words come from the feed transcript.';

/** `count` lines `every` seconds apart from `start`, speakers in turn. */
function talk(
  speakers: Array<string>,
  count: number,
  { every = 10, start = 5, words = MADE_UP } = {}
): Array<Line> {
  return Array.from({ length: count }, (_, i) => ({
    at: start + i * every,
    speaker: speakers[i % speakers.length]!,
    text: `Line ${i + 1}. ${words}`
  }));
}

/** `count` short caption lines, 3.5 seconds apart, with no speakers. */
function captions(count: number): Array<Line> {
  return Array.from({ length: count }, (_, i) => ({
    at: Math.round(i * 35) / 10,
    speaker: '',
    text: `Caption ${i + 1}, a few words long.`
  }));
}

const NOTES = `<p>A long look at a quiet stage, with <a href="https://example.com/notes">a link in the notes</a> and some <strong>formatting</strong>.</p>
<h2>Links</h2>
<ul>
<li><a href="https://example.com/css">CSS anchor positioning</a></li>
<li><a href="https://example.com/js">JavaScript signals</a></li>
<li><a href="https://example.com/html">The popover attribute</a></li>
</ul>
<h2>Chapters</h2>
<p>00:00 Hello<br>01:30 The stage<br>03:00 Whatnot</p>
<h2>Whatnot</h2>
<p>${'Every episode ends somewhere. '.repeat(12).trim()}</p>`;

const feedHosts: Array<FeedPerson> = [
  { name: hosts.ada.name, role: 'host', href: 'https://example.com/ada' },
  { name: hosts.grace.name, role: 'host', href: 'https://example.com/grace' }
];

/**
 * The episodes the suite opens by name, newest first, so each has the
 * neighbors its tests need. Every one plays the same five minutes of
 * silence; video episodes play the same five minutes of color bars.
 */
const featuredEpisodes = {
  /** The newest: the home page's hero, video with a JSON feed transcript. */
  hero: {
    guid: 'fixture-hero',
    title: 'Will the Robots Write Our CSS? The Quiet Picture',
    number: 70,
    type: 'full',
    published: day('2026-11-20'),
    duration: 4375,
    summary:
      '<p>The newest episode, with video, a JSON transcript in the feed, people from the feed and long show notes.</p>',
    notes: NOTES,
    art: art('episode-teal.jpg'),
    video: true,
    feedTranscript: {
      format: 'json',
      lines: talk([hosts.ada.name, hosts.grace.name, 'Feed Guest'], 60)
    },
    people: [
      ...feedHosts,
      {
        name: 'Feed Guest',
        role: 'guest',
        img: art('person-feed.jpg'),
        href: 'https://example.com/feed-guest'
      }
    ]
  },
  /** The hero's older neighbor, with video. */
  heroNeighbor: {
    guid: 'fixture-hero-neighbor',
    title: 'Color Bars and Other Quiet Pictures',
    number: 69,
    type: 'full',
    published: day('2026-11-13'),
    duration: 4611,
    summary: '<p>A video episode with nothing else to it.</p>',
    art: art('episode-amber.jpg'),
    video: true
  },
  /**
   * Every section of an episode page: notes, people (two hosts, two guests),
   * a sponsor, a long VTT feed transcript and numbered neighbors.
   */
  sections: {
    guid: 'fixture-sections',
    title: 'Flogging Fixtures with Casey and Devon',
    number: 68,
    type: 'full',
    published: day('2026-11-06'),
    duration: 5173,
    summary:
      '<p>Every section of an episode page: notes, people, a sponsor, a transcript and more episodes.</p>',
    notes: NOTES,
    video: true,
    feedTranscript: {
      format: 'vtt',
      // Captions as hosts send them: short, unvoiced and many (an hour's
      // worth), so the open transcript is as long as a real one.
      lines: captions(1200)
    }
  },
  sectionsNeighbour: {
    guid: 'fixture-sections-neighbor',
    title: 'Another Video Before the Sections',
    number: 67,
    type: 'full',
    published: day('2026-10-30'),
    duration: 4412,
    summary: '<p>A video episode, older than the one with every section.</p>',
    video: true
  },
  /**
   * The split stage: video beside a long timed markdown transcript whose
   * speakers are named as in the cast, and a sponsor.
   */
  split: {
    guid: 'fixture-split',
    title: 'Splitting the Stage Between Picture and Words',
    number: 66,
    type: 'full',
    published: day('2026-10-23'),
    duration: 3747,
    summary:
      '<p>A video episode with a timed markdown transcript, for the split stage.</p>',
    video: true,
    markdown: {
      style: 'timed',
      lines: talk([hosts.ada.name, hosts.grace.name], 200, { every: 6, start: 81 })
    }
  },
  /**
   * A guest on their only episode, beside a guest host; she speaks first at
   * 0:52 and Ada speaks again after a minute.
   */
  firstTimer: {
    guid: 'fixture-first-timer',
    title: 'Why Fixtures Might Be Your Best Career Move w/ Priya Newcomer',
    number: 65,
    type: 'full',
    published: day('2026-10-16'),
    duration: 2527,
    summary:
      '<p>A first-time guest and a guest host, with a timed markdown transcript.</p>',
    video: true,
    markdown: {
      style: 'timed',
      lines: [
        { at: 5, speaker: hosts.ada.speaksAs, text: 'Welcome back to the fixture show.' },
        { at: 30, speaker: guests.jordan.name, text: 'Glad to be hosting this one.' },
        ...talk([guests.priya.name, hosts.ada.speaksAs, guests.jordan.name], 30, {
          every: 14,
          start: 52
        })
      ]
    }
  },
  /**
   * A very long markdown transcript (620 turns) in which a guest shares
   * Ada's transcript surname and first speaks at 1:00.
   */
  longTranscript: {
    guid: 'fixture-long-transcript',
    title: 'Six Hundred Turns of Talk',
    number: 64,
    type: 'full',
    published: day('2026-10-09'),
    duration: 3437,
    summary: '<p>An audio episode with a very long markdown transcript.</p>',
    markdown: {
      style: 'timed',
      lines: [
        ...talk([hosts.ada.speaksAs], 11, { every: 5, start: 5 }),
        ...talk([guests.tess.name, hosts.ada.speaksAs], 609, { every: 5, start: 60 })
      ]
    }
  },
  /** Casey's newest other episode, two away from `sections`. */
  ethics: {
    guid: 'fixture-ethics',
    title: 'Open-Source Ethics with Casey Archer',
    number: 63,
    type: 'full',
    published: day('2026-10-02'),
    duration: 3406,
    summary: '<p>An audio episode with Casey.</p>'
  },
  /** A markdown transcript and a feed transcript: the markdown wins. */
  markdownAndFeed: {
    guid: 'fixture-markdown-and-feed',
    title: 'Throwback Fixtures, Markdown Fandom and CSS',
    number: 62,
    type: 'full',
    published: day('2026-09-25'),
    duration: 3930,
    summary:
      '<p>Have you ever wondered which transcript wins? This audio episode has a markdown one and one in the feed.</p>',
    art: art('episode-amber.jpg'),
    // Through an analytics prefix's two redirects, with no length.
    enclosure: { url: `${ORIGINS.tracker}/a/quiet-5min.mp3`, type: 'audio/mpeg' },
    markdown: {
      style: 'timed',
      lines: talk([hosts.ada.speaksAs, hosts.grace.speaksAs], 30)
    },
    feedTranscript: {
      format: 'vtt',
      lines: talk([hosts.ada.speaksAs, hosts.grace.speaksAs], 30, {
        words: FEED_ONLY_WORDS
      })
    }
  },
  /**
   * A short stage: audio only, nobody in the cast, and a markdown
   * transcript without cues, so the live lines come from the feed's VTT.
   */
  shortStage: {
    guid: 'fixture-short-stage',
    title: 'A Short Stage',
    number: 61,
    type: 'full',
    published: day('2026-09-18'),
    duration: 3317,
    // As long as a real description, which the stage shows cut to 260
    // characters.
    summary: `<p>An audio episode whose stage is short. ${'Its description runs on like a real one, past what the stage shows. '.repeat(8)}</p>`,
    markdown: {
      style: 'speaker-first',
      lines: talk([hosts.ada.speaksAs, hosts.grace.speaksAs], 20)
    },
    feedTranscript: {
      format: 'vtt',
      lines: talk([hosts.ada.speaksAs, hosts.grace.speaksAs], 20)
    }
  },
  /** Only a feed transcript, in SRT. */
  feedOnly: {
    guid: 'fixture-feed-only',
    title: 'Dark Rye, SubRip and Whatnot',
    number: 60,
    type: 'full',
    published: day('2026-09-11'),
    duration: 2657,
    summary: '<p>An audio episode with an SRT transcript in the feed and no markdown.</p>',
    feedTranscript: {
      format: 'srt',
      lines: talk([hosts.ada.speaksAs, hosts.grace.speaksAs], 30)
    }
  },
  bonus: {
    guid: 'fixture-bonus',
    title: 'Fixture Crossover: AI, VR and the Future of Testing',
    type: 'bonus',
    published: day('2026-09-08'),
    duration: 2200,
    summary:
      '<p>In this crossover episode, the hosts join another made-up show. A bonus has no number.</p>',
    art: art('episode-amber.jpg'),
    // Named by its slug, as a bonus episode's markdown transcript must be.
    markdown: {
      style: 'timed',
      lines: talk([hosts.ada.speaksAs, hosts.grace.speaksAs], 20)
    }
  }
} satisfies Record<string, FixtureEpisode>;

const TOPICS = [
  'CSS Container Queries',
  'JavaScript Signals',
  'AI Coding Tools',
  'HTML Popovers',
  'Web Components',
  'Accessible Dialogs',
  'Edge Rendering',
  'Design Tokens'
];

const LONG_TITLE =
  'A Very Long Title About Everything a Podcast Episode Might Cover in One Sitting, Including CSS, JavaScript, Accessibility, Performance, Design Systems, Testing, Deployment and Whatever Else Came Up';

const IMAGE_NOTES = `<p>Show notes with an image, a list and a link:</p>
<p><img src="${art('episode-teal.jpg')}" alt="Color"></p>
<ul><li>One</li><li><a href="https://example.com/two">Two</a></li></ul>
${'<p>A long paragraph of notes. '.repeat(40)}</p>`;

/** Lines of show notes that open with a timestamp but quote the show. */
const QUOTES = `<p><strong>Quotes</strong></p>
<p>[00:20] - “A quiet picture is worth a thousand color bars.” ~ Grace Byte<br>[01:40] - “I have never heard silence compressed this well.” ~ AdaTheHost<br>[04:10] - “Five minutes is a long time to say nothing.” ~ Grace Byte</p>`;

/** The chapters the notes of episode 26 list, as `[seconds, title]`. */
export const NOTES_CHAPTERS: Array<[number, string]> = [
  [0, 'Intro'],
  [45, 'What a chapter is for'],
  [90, 'Reading & writing timestamps'],
  [150, 'Hot take: is silence a codec?'],
  [240, 'Plugs']
];

const chapterClock = (seconds: number) =>
  `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

/** The chapters of episode 28's podcast:chapters file, a hidden one included. */
export const JSON_CHAPTERS: Array<JsonChapter> = [
  { startTime: 0, title: 'Welcome back' },
  { startTime: 30, title: 'The news, briefly', url: 'https://example.com/news' },
  { startTime: 60, title: 'An advertisement', toc: false },
  { startTime: 75.5, title: 'How the color bars are made, one generated frame at a time' },
  { startTime: 140, title: 'Letters from listeners' },
  { startTime: 200, title: 'What we got wrong last time' },
  { startTime: 255, title: 'Goodbye' }
];

/**
 * What real feeds send that the site must survive, each on an episode of
 * the back catalog (by number). The build must not fail on any of them.
 */
const quirks: Record<number, Partial<FixtureEpisode>> = {
  // Artwork: redirected across hosts (flightcast's art redirected to S3,
  // which Astro once failed on), named by a query, in other formats,
  // mislabeled, very large, and over plain http.
  58: { art: art('moved/episode-teal.jpg') },
  57: { art: art('image?id=episode-amber') },
  56: { art: art('episode-plum.png') },
  55: { art: art('episode-sage.webp') },
  54: { art: art('unlabeled/episode-teal.jpg') },
  52: { art: art('episode-large.jpg') },
  51: { art: art('episode-amber.jpg').replace('https:', 'http:') },
  // Artwork that can't load: gone (404), or a web page where the image
  // should be.
  50: { art: art('gone/episode-teal.jpg') },
  53: { art: art('page/episode-teal.jpg') },
  // Enclosures: a type that doesn't match the file.
  49: { enclosure: { url: AUDIO, type: 'audio/x-m4a', length: 1 } },
  // Text: escaped rather than CDATA, entities and markup in the title,
  // unicode, and very long titles and notes.
  48: {
    title: 'Q&A: <dialog> & Friends',
    escapedSummary: true,
    summary: '<p>An <em>escaped</em> description &amp; its entities.</p>'
  },
  47: { title: 'Café Ünïcödé 🎙️ — Ça Va?' },
  46: { title: LONG_TITLE, notes: IMAGE_NOTES },
  // Metadata: two seasons, a time zone, and an episode dated in the future.
  45: { season: 3 },
  44: { published: '2025-08-14T23:30:00-07:00', season: 2 },
  43: { published: '2030-01-01T00:00:00Z' },
  // Feed transcripts that fail: no type, the wrong Content-Type, missing,
  // malformed and empty. Each page still builds, without its transcript.
  42: { feedTranscript: { format: 'vtt', lines: talk(['Speaker'], 5), type: null } },
  41: { feedTranscript: { format: 'json', lines: talk(['Speaker'], 5), served: 'mislabeled' } },
  40: { feedTranscript: { format: 'vtt', lines: [], served: 'missing' } },
  39: { feedTranscript: { format: 'json', lines: [], raw: '{"segments": [' } },
  38: { feedTranscript: { format: 'vtt', lines: [], raw: '' } },
  // Item shapes: a duration as HH:MM:SS or MM:SS (past the hour), a guid with
  // no isPermaLink (on a video episode, whose video the site finds by guid),
  // no guid at all (so its audio has an address of its own, as real ones
  // do), no episodeType, only an itunes:summary, and a title in numeric
  // character references.
  37: { duration: 3723, written: { duration: 'HH:MM:SS' } },
  36: { duration: 4077, written: { duration: 'MM:SS' } },
  35: { video: true, written: { guid: 'plain' } },
  34: {
    enclosure: { url: `${AUDIO}?item=34`, type: 'audio/mpeg', length: AUDIO_BYTES },
    written: { guid: 'missing' }
  },
  32: { written: { episodeType: 'missing' } },
  31: {
    summary: 'A description only itunes:summary carries, as plain text.',
    written: { description: 'summary-only' }
  },
  // Chapters: a JSON file (beside a list of them in the notes, and a video),
  // Podlove's, a list in the notes above some quotes, a JSON file that has
  // gone, and notes with only quotes, which are not chapters.
  28: {
    duration: 300,
    video: true,
    notes: `<p>Six chapters from a file.</p><p>${JSON_CHAPTERS.filter(({ toc }) => toc !== false).map(({ startTime, title }) => `${chapterClock(Math.floor(startTime))} ${title}`).join('<br>')}</p><p>And a line after them.</p>`,
    feedChapters: { json: JSON_CHAPTERS }
  },
  27: {
    duration: 301,
    feedChapters: {
      podlove: [
        { start: '0', title: 'Podlove opens' },
        { start: '01:30.500', title: 'Simple & plain', href: 'https://example.com/podlove' },
        { start: '00:03:20', title: 'Podlove closes' }
      ]
    }
  },
  26: {
    duration: 302,
    notes: `<p>An episode whose notes list its chapters.</p>
<p>In this episode:</p>
<h3>Chapters</h3>
<ul>
${NOTES_CHAPTERS.map(([start, title]) => `<li><strong>(${chapterClock(start)})</strong> - ${title.replace('&', '&amp;')}</li>`).join('\n')}
</ul>
${QUOTES}`
  },
  25: { duration: 303, feedChapters: { json: 'missing' } },
  24: { duration: 304, notes: `<p>Nothing here is a chapter.</p>${QUOTES}` },
  29: { title: 'It’s the Café’s 😀 Hour', written: { title: 'numeric-entities' } },
  // The guid of the episode before it, as a feed copied by hand can have.
  12: { guid: 'fixture-archive-11' },
  // No itunes:episode, on the first of Robin Row's episodes.
  3: { number: undefined }
};

/**
 * The back catalog: plain audio episodes a fortnight apart back into 2024,
 * so the explorer has enough cards to window its grid and years to filter by.
 */
const ARCHIVE_SIZE = 58;
const archive: Array<FixtureEpisode> = Array.from(
  { length: ARCHIVE_SIZE },
  (_, i) => {
    const number = ARCHIVE_SIZE - i;
    const topic = TOPICS[i % TOPICS.length]!;
    return {
      guid: `fixture-archive-${number}`,
      title: `${topic}, Part ${Math.floor(i / TOPICS.length) + 1}`,
      number,
      type: 'full',
      published: new Date(Date.UTC(2026, 8, 4) - i * 14 * 86_400_000)
        .toISOString()
        .replace('.000', ''),
      // Distinct lengths, so each sort has one right order.
      duration: 1800 + ((i * 37) % ARCHIVE_SIZE) * 60 + i,
      summary: `<p>Episode ${number} of the back catalog, about ${topic}.</p>`,
      ...quirks[number]
    };
  }
);

const trailerItem: FixtureEpisode = {
  guid: 'fixture-trailer',
  title: 'The Show Trailer',
  type: 'trailer',
  published: day('2024-01-01'),
  duration: 60,
  summary: '<p>A trailer, which the archive leaves out.</p>'
};

const withPath = <T extends FixtureEpisode>(episode: T): T & Episode => {
  const slug = dasherize(episode.title);
  return { ...episode, slug, path: `/${slug}` };
};

export const featured = Object.fromEntries(
  Object.entries(featuredEpisodes).map(([key, episode]) => [
    key,
    withPath(episode as FixtureEpisode)
  ])
) as { [K in keyof typeof featuredEpisodes]: Episode };

/** Every item in the feed, in feed order. */
export const feedItems: Array<Episode> = [
  ...Object.values(featured),
  ...archive.map(withPath),
  withPath(trailerItem)
];

/** The feed's trailer: on the home page, but no episode. */
export const trailer = withPath(trailerItem);

/** The episodes the site shows, in feed order, as `getAllEpisodes` returns them. */
export const episodes = feedItems.filter(({ type }) => type !== 'trailer');

/** The back catalog's episode by its place in it, which is its number. */
export const archived = (number: number) =>
  episodes.find((episode) => episode.guid === `fixture-archive-${number}`)!;

/** Casey's third episode, deep in the back catalog. */
export const caseyArchive = archived(30);

export const show = {
  title: 'The Fixture Show',
  language: 'en',
  categories: ['Technology', 'Society & Culture', 'Society & Culture > Personal Journals'],
  description:
    'The Fixture Show is a made-up podcast that exists to test Starpod. Every episode is five minutes of silence.',
  link: 'https://fixture.starpod.dev',
  art: art('show.jpg'),
  funding: { label: 'Support The Fixture Show', url: 'https://example.com/support?from=feed&tier=1' }
};
