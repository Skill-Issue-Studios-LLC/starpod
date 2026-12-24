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

/**
 * How far down the page the reader was, where the router brought it in by Back
 * or Forward; null where by a link. Undefined on the page the browser loaded.
 */
let routed: number | null | undefined;
// Read as the router reads it: by the time it swaps the page, the last page's
// scroll may have been saved over it.
let popped = 0;
globalThis.window?.addEventListener('popstate', ({ state }) => {
  popped = Number(state?.scrollY) || 0;
});
globalThis.document?.addEventListener('astro:before-swap', ({ navigationType }) => {
  routed = navigationType === 'traverse' ? popped : null;
});

/** How far down this page the reader was, if Back, Forward or a reload brought them to it again. */
export function placeLeft(): number | undefined {
  if (routed !== undefined) {
    return routed ?? undefined;
  }
  const [visit] = performance.getEntriesByType('navigation') as Array<
    PerformanceNavigationTiming | undefined
  >;
  return visit && visit.type !== 'navigate' ? history.state?.scrollY || undefined : undefined;
}

/** Offer a link's moment on its episode's page. Returns the way to withdraw it. */
export function offerMoment(id: string, moment: Moment) {
  const here = location.pathname + location.search;
  const listening = isPlaying.peek() && currentEpisode.peek()?.id === id;
  if (typeof routed === 'number' && (listening || played.has(here))) {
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

/** The start last taken from a link, which its file may turn out not to have. */
export let taken: { id: string; start: number } | undefined;

/** `id` is starting to play: where its link says to, if one is waiting. */
export function takeMoment(id: string): number | undefined {
  const offer = offered.peek();
  if (offer?.id !== id) {
    const under = inClip(id);
    if (!under) {
      clip.value = null;
    } else if (under.phase === 'over') {
      clip.value = { ...under, phase: 'through' };
    }
    return undefined;
  }
  played.add(address);
  const { end, start } = offer;
  offered.value = null;
  clip.value = end === undefined ? null : { id, start, end, phase: 'playing' };
  taken = { id, start };
  return start;
}

/**
 * The visitor went to `time` in `id` themselves, not to where its link says:
 * outside its clip, the clip is over with.
 */
export function leaveMoment(id: string | undefined, time: number) {
  if (offered.peek()?.id === id) {
    offered.value = null;
  }
  const under = inClip(id);
  if (under && (time < under.start - 1 || time >= under.end)) {
    clip.value = null;
  }
}

/** Has playback of `id` just stopped at the end of its clip? True once. */
export function clipEnds(id: string | undefined, time: number): boolean {
  const under = inClip(id);
  if (under?.phase === 'playing' && time >= under.end) {
    clip.value = { ...under, phase: 'over' };
    return true;
  }
  if (under?.phase === 'through' && time > under.end) {
    clip.value = null;
  }
  return false;
}

/**
 * The clip `id` is in, or stopped at the end of, if any. The listener's own
 * place is somewhere else.
 */
export function inClip(id: string | undefined): Clip | null {
  const under = clip.peek();
  return under?.id === id ? under : null;
}
