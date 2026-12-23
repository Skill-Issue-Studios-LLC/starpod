/**
 * The moment the visitor's link named (`?t=`, `?end=`), in two parts that can
 * hold different episodes: what the page offers, and what the player is in.
 */
import { signal } from '@preact/signals';

import type { Moment } from '../../lib/moment';
import { currentEpisode, isPlaying } from '../state';

/**
 * The page's link, waiting for Play, which starts there. The place this
 * episode was left at last time stays saved until then.
 */
export const offered = signal<(Moment & { id: string }) | null>(null);

/**
 * The clip the player is in. The listener's own place stays saved until they
 * leave it.
 *
 *   playing  stops at its end
 *   through  plays on past its end, and is over with there
 *   over     stopped at its end; Play goes on past it
 */
export type Clip = Required<Moment> & { id: string; phase: 'playing' | 'through' | 'over' };

export const clip = signal<Clip | null>(null);

/**
 * The addresses whose moment has been played, without their hash, which a
 * section link changes. Going back to one, with the episode long past that
 * moment, doesn't offer it again.
 */
const played = new Set<string>();
let address = '';

/** The page was reached by Back or Forward, not by following a link. */
let returned = false;
globalThis.document?.addEventListener('astro:before-swap', ({ navigationType }) => {
  returned = navigationType === 'traverse';
});

/** Offer a link's moment on its episode's page. Returns the way to withdraw it. */
export function offerMoment(id: string, moment: Moment) {
  const here = location.pathname + location.search;
  const listening = isPlaying.peek() && currentEpisode.peek()?.id === id;
  if (returned && (listening || played.has(here))) {
    return;
  }
  address = here;
  const offer = { ...moment, id };
  offered.value = offer;
  return () => {
    if (offered.peek() === offer) {
      offered.value = null;
    }
  };
}

/** `id` is starting to play: where its link says to, if one is waiting. */
export function takeMoment(id: string): number | undefined {
  const offer = offered.peek();
  if (offer?.id !== id) {
    const under = clip.peek();
    // Playing on past the clip's end, or another episode instead.
    if (under && (under.phase === 'over' || under.id !== id)) {
      clip.value = null;
    }
    return undefined;
  }
  played.add(address);
  const { end, start } = offer;
  offered.value = null;
  clip.value = end === undefined ? null : { id, start, end, phase: 'playing' };
  return start;
}

/** `id` is now at `time`: outside its clip, the clip is over with. */
export function leaveClip(id: string | undefined, time: number) {
  const under = clip.peek();
  if (under && under.id === id && (time < under.start - 1 || time >= under.end)) {
    clip.value = null;
  }
}

/** The visitor went to `time` in `id` themselves, not to where its link says. */
export function leaveMoment(id: string | undefined, time: number) {
  if (offered.peek()?.id === id) {
    offered.value = null;
  }
  leaveClip(id, time);
}

/** Has playback of `id` just stopped at the end of its clip? True once. */
export function clipEnds(id: string | undefined, time: number): boolean {
  const under = clip.peek();
  if (!under || under.phase === 'over' || under.id !== id || time < under.end) {
    return false;
  }
  const stops = under.phase === 'playing';
  clip.value = stops ? { ...under, phase: 'over' } : null;
  return stops;
}

/** Is `id` in its clip, or stopped at its end? The listener's own place is elsewhere. */
export function inClip(id: string | undefined): boolean {
  return id !== undefined && clip.peek()?.id === id;
}
