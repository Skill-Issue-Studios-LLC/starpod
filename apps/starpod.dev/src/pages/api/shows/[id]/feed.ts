import type { APIRoute } from 'astro';
import * as v from 'valibot';

import { findGuests, notYetOn } from '../../../../lib/guest-suggestions';
import type { NewFeed } from '../../../../lib/new-feed';
import { moveFeed } from '../../../../server/db/store';
import { draftFromFeed, FeedError, readEpisodes, withoutNotes } from '../../../../server/feed';
import { findShow, readTyped } from '../../../../server/find-show';
import { accountOf, noSuchShow, ownedShow, parseBody, problem, tooMany } from '../../../../server/http';

export const prerender = false;

const Body = v.object({ url: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(2000)) });

/**
 * POST reads another feed address for the show as it is now, for its owner to
 * look over. PUT makes it the show's: its title and artwork at once, and its
 * address in the draft, which Publish puts live.
 */
const read =
  (take: boolean): APIRoute =>
  async ({ params, request, locals }) => {
    const show = await ownedShow(locals, params.id);
    if (show instanceof Response) return show;
    const body = await parseBody(request, Body);
    if (body instanceof Response) return body;
    // A PUT takes what the POST before it read.
    const maxAgeMs = take ? undefined : 0;
    try {
      const { kind } = readTyped(body.url);
      if (kind === 'name' || kind === 'spotify') {
        throw new FeedError('Paste your feed’s web address. Your podcast host shows it in your show’s settings.');
      }
      const found = await findShow(accountOf(locals), body.url, show.feed.appleId, maxAgeMs);
      if (!found.ok) return tooMany(found);
      if ('matches' in found) throw new Error('An address has no matches to pick from.');
      const { feed } = found;
      const { episodes: noted } = await readEpisodes(feed.url, maxAgeMs);
      const episodes = withoutNotes(noted);
      if (take && !(await moveFeed(show.id, show.ownerId, feed))) return noSuchShow();
      return Response.json({
        url: feed.url,
        title: feed.title,
        artwork: feed.artwork,
        fromFeed: draftFromFeed(feed),
        episodes,
        guests: notYetOn(findGuests(feed, noted), show.draft.people, episodes)
      } satisfies NewFeed);
    } catch (error) {
      if (error instanceof FeedError) return problem(error.message, 422);
      throw error;
    }
  };

export const POST = read(false);
export const PUT = read(true);
