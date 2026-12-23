/**
 * The moment the visitor's link named (`?t=`, `?end=`), from arriving to
 * leaving it:
 *
 *   ready    waiting for Play, which starts there. The place this episode was
 *            left at last time stays saved until then.
 *   playing  a clip under way, which stops at its end
 *   over     a clip that stopped at its end; Play goes on past it
 *
 * A moment with no end is done with once it has started.
 */
import { signal } from '@preact/signals';

import type { Moment } from '../../lib/moment';
import { currentEpisode, isPlaying } from '../state';

/** `id` is the episode it is in. Only a clip has anywhere to go after `ready`. */
export type LinkedMoment = { id: string } & (
  | (Moment & { phase: 'ready' })
  | (Required<Moment> & { phase: 'playing' | 'over' })
);

export const linked = signal<LinkedMoment | null>(null);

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
  const offer: LinkedMoment = { ...moment, id, phase: 'ready' };
  linked.value = offer;
  return () => {
    if (linked.peek() === offer) {
      linked.value = null;
    }
  };
}

/** `id` is starting to play: where its link says to, if one is waiting. */
export function takeMoment(id: string): number | undefined {
  const moment = linked.peek();
  if (!moment) {
    return undefined;
  }
  if (moment.phase !== 'ready') {
    // Playing on past the clip's end, or another episode instead.
    if (moment.phase === 'over' || moment.id !== id) {
      linked.value = null;
    }
    return undefined;
  }
  if (moment.id !== id) {
    return undefined;
  }
  played.add(address);
  const { end, start } = moment;
  linked.value = end === undefined ? null : { id, start, end, phase: 'playing' };
  return start;
}

/** The visitor went to `time` in `id` themselves: outside the moment, it is over with. */
export function leaveMoment(id: string | undefined, time: number) {
  const moment = linked.peek();
  if (
    moment &&
    moment.id === id &&
    (moment.phase === 'ready' || time < moment.start - 1 || time >= moment.end)
  ) {
    linked.value = null;
  }
}

/** Has playback of `id` just reached the end of its clip? True once. */
export function clipEnds(id: string | undefined, time: number): boolean {
  const moment = linked.peek();
  if (moment?.phase !== 'playing' || moment.id !== id || time < moment.end) {
    return false;
  }
  linked.value = { ...moment, phase: 'over' };
  return true;
}

/** Is `id` in its clip, or stopped at its end? The listener's own place is elsewhere. */
export function inClip(id: string | undefined): boolean {
  const moment = linked.peek();
  return moment !== null && moment.id === id && moment.phase !== 'ready';
}
