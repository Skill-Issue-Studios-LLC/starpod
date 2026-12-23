/**
 * The `pages` option: extra pages written in the config, each a path, a
 * title and a list of sections. It is all JSON, so a tool can write a page as
 * well as a person can.
 */
import {
  array,
  check,
  type InferOutput,
  literal,
  maxValue,
  minLength,
  minValue,
  number,
  optional,
  pipe,
  regex,
  strictObject,
  string,
  transform,
  variant
} from 'valibot';

/** First segments of the paths Starpod's own routes and files live under. */
export const RESERVED: ReadonlySet<string> = new Set([
  '404',
  '_astro',
  '_starpod',
  'about',
  'api',
  'collections',
  'contact',
  'embed',
  'episodes-index',
  'for-llms',
  'index',
  'pagefind',
  'people',
  'transcript-index'
]);

export const text = (name: string) => pipe(string(`${name} must be text`), regex(/\S/, `${name} is required`));

/** http(s), mail and phone links, and links within the site. */
const SAFE_HREF = /^(?:https?:\/\/|mailto:|tel:|\/(?![/\\\t\r\n])|#)/i;
export const isSafeHref = (href: string) => SAFE_HREF.test(href);
const SAFE_SRC = /^(?:https?:\/\/|\/(?![/\\\t\r\n]))/i;

const LinkSchema = strictObject({
  label: text('a link’s label'),
  href: pipe(
    text('a link’s href'),
    check(isSafeHref, 'href must be an http(s), mailto: or tel: link, a path like "/contact", or a "#" anchor')
  )
});

/** What every section may open with; `intro` is markdown. */
const opening = {
  heading: optional(string('heading must be text')),
  intro: optional(string('intro must be markdown text'))
};

const items = <T extends Parameters<typeof array>[0]>(item: T) =>
  pipe(array(item, 'items must be a list'), minLength(1, 'items needs at least one entry'));

/** A big number and what it counts. */
const stat = {
  value: text('a stat’s value'),
  label: text('a stat’s label')
};

const PhotoSchema = strictObject({
  /** A URL, or the filename of an image in the site's src/img/pages/. */
  src: text('a photo’s src'),
  alt: string('every photo needs alt text (an empty string for a decorative one)'),
  caption: optional(string()),
  /** Set over the photo. */
  stat: optional(strictObject(stat))
});

const SECTIONS = [
  /** Markdown. */
  strictObject({ type: literal('text'), ...opening, body: text('body') }),
  /** What's for sale: a name, a price, what it includes, and where to buy. */
  strictObject({
    type: literal('packages'),
    ...opening,
    items: items(
      strictObject({
        name: text('a package’s name'),
        price: text('a package’s price'),
        period: optional(string()),
        includes: array(string(), 'includes must be a list'),
        link: optional(LinkSchema)
      })
    )
  }),
  /** Big numbers. */
  strictObject({
    type: literal('stats'),
    ...opening,
    items: items(strictObject({ ...stat, detail: optional(string()) }))
  }),
  /** Parts of a whole as bars, such as listeners by country. */
  strictObject({
    type: literal('shares'),
    ...opening,
    items: items(
      strictObject({
        label: text('a share’s label'),
        percent: pipe(
          number('percent must be a number'),
          minValue(0, 'percent is at least 0'),
          maxValue(100, 'percent is at most 100'),
          transform((percent) => Math.round(percent * 10) / 10)
        )
      })
    )
  }),
  strictObject({ type: literal('photos'), ...opening, items: items(PhotoSchema) }),
  /** A video file, which loads once it is played. */
  strictObject({
    type: literal('video'),
    ...opening,
    title: text('a video’s title'),
    /** A URL, or the path of a file in the site's public/. */
    src: pipe(
      text('a video’s src'),
      regex(SAFE_SRC, 'src must be an http(s) URL, or the path of a file in public/, like "/video/reel.mp4"')
    ),
    /** The picture before it plays: a URL, or a filename in src/img/pages/. */
    poster: optional(string()),
    /** A WebVTT file in the site's public/. From another site, browsers would refuse it. */
    captions: optional(
      pipe(
        string('captions must be text'),
        regex(/^\/(?![/\\\t\r\n])/, 'captions must be the path of a file in public/, like "/video/reel.vtt"')
      )
    ),
    caption: optional(string())
  }),
  /** A card each: a photo, what they do, a few facts and a link. */
  strictObject({
    type: literal('people'),
    ...opening,
    items: items(
      strictObject({
        name: text('a person’s name'),
        /** A URL, or a filename in src/img/pages/. */
        photo: optional(string()),
        role: optional(string()),
        facts: optional(array(string(), 'facts must be a list')),
        link: optional(LinkSchema)
      })
    )
  }),
  strictObject({
    type: literal('quotes'),
    ...opening,
    items: items(
      strictObject({
        text: text('a quote’s text'),
        name: text('a quote’s name'),
        detail: optional(string()),
        href: optional(LinkSchema.entries.href),
        /** Their face, as a host's `img`: a URL, or a filename in src/img/people/. */
        img: optional(string()),
        /** What a post drew, such as likes and views. */
        counts: optional(array(strictObject(stat), 'counts must be a list'))
      })
    )
  }),
  /** Questions and answers; an answer is markdown. */
  strictObject({
    type: literal('questions'),
    ...opening,
    items: items(strictObject({ question: text('a question'), answer: text('an answer') }))
  }),
  /** Those in `items`, or everyone who has sponsored an episode, from the site's cast source. */
  strictObject({
    type: literal('sponsors'),
    ...opening,
    items: optional(
      items(
        strictObject({
          name: text('a sponsor’s name'),
          href: LinkSchema.entries.href,
          /** A square SVG or PNG: a URL, or a filename in src/img/sponsors/. */
          img: optional(string()),
          text: optional(string())
        })
      )
    )
  }),
  /** Links as buttons, the first one solid. */
  strictObject({ type: literal('buttons'), ...opening, items: items(LinkSchema) })
] as const;

export const SECTION_TYPES = SECTIONS.map((section) => section.entries.type.literal);

const SectionSchema = variant('type', [...SECTIONS], `a section's type is one of: ${SECTION_TYPES.join(', ')}`);

const PageSchema = strictObject({
  path: pipe(
    string('every page needs a path'),
    regex(
      /^[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/,
      'path is lowercase words joined by hyphens, without a leading slash (e.g. "sponsor" or "events/live")'
    ),
    check((path) => !RESERVED.has(path.split('/')[0]!), 'path starts with a name Starpod already uses'),
    check((path) => !/^(?:\d+|bonus)$/.test(path), 'path is one an episode’s number would use')
  ),
  title: text('title'),
  /** The lede under the title; markdown. */
  intro: optional(string('intro must be markdown text')),
  /** Beside the title. */
  photo: optional(PhotoSchema),
  /** Under the intro. */
  buttons: optional(items(LinkSchema)),
  /** For search results and link previews; the intro by default. */
  description: optional(string('description must be text')),
  sections: array(SectionSchema, 'sections must be a list')
});

export type CustomPage = InferOutput<typeof PageSchema>;
export type PageSection = InferOutput<typeof SectionSchema>;

export const PagesSchema = optional(
  pipe(
    array(PageSchema, 'pages must be a list'),
    check(
      (pages) => new Set(pages.map((page) => page.path)).size === pages.length,
      'every page needs its own path'
    )
  )
);
