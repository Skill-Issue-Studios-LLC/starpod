/**
 * The `collections` option: groups of episodes a visitor can browse and play
 * through, such as "Start here". It is all JSON.
 */
import {
  array,
  check,
  type InferOutput,
  optional,
  pipe,
  regex,
  strictObject,
  string
} from 'valibot';

import { queryTerms } from '../components/explorer/query';

const text = (name: string) =>
  pipe(string(`${name} must be text`), regex(/\S/, `${name} is required`));

const CollectionSchema = pipe(
  strictObject({
    slug: pipe(
      string('every collection needs a slug'),
      regex(
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/,
        'slug is lowercase words joined by hyphens (e.g. "start-here")'
      )
    ),
    title: text('title'),
    /** The lede under the title; markdown. */
    intro: optional(string('intro must be markdown text')),
    /** For search results and link previews; the intro by default. */
    description: optional(string('description must be text')),
    /** Episodes by feed id or slug, in the order they play. */
    episodes: optional(
      array(text('an episode’s feed id or slug'), 'episodes must be a list of feed ids or slugs')
    ),
    /**
     * Every episode whose title holds one of these, newest first, after
     * `episodes`. Each is searched for as the site's search does
     * (`matchesWords`). Titles only: show notes mention far more than an
     * episode is about.
     */
    match: optional(
      array(
        pipe(
          string('match must be a list of words'),
          // Search drops symbols, so "c++" would match every word in c.
          check(
            (words) => queryTerms(words).some((term) => term.length > 1 || term > '\x7f'),
            'a match needs a word of two or more letters or digits'
          )
        ),
        'match must be a list of words'
      )
    )
  }),
  check(
    ({ episodes, match }) => Boolean(episodes || match),
    'a collection needs episodes, match, or both'
  )
);

export type Collection = InferOutput<typeof CollectionSchema>;

export const CollectionsSchema = optional(
  pipe(
    array(CollectionSchema, 'collections must be a list'),
    check(
      (collections) => new Set(collections.map(({ slug }) => slug)).size === collections.length,
      'every collection needs its own slug'
    )
  )
);
