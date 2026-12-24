/**
 * The sleep timer: after some minutes of listening, or at the end of the
 * chapter or the episode, the sound fades out and the player pauses. It
 * lives as long as the player does, so it carries on across pages. It runs
 * off the player's clock and has no timer of its own: paused or loading, it
 * waits.
 */
import { computed, effect, signal, untracked } from '@preact/signals';

import type { Chapter } from '../../lib/chapters';
import { formatClock } from '../../utils/playable';
import {
  currentEpisode,
  currentTime,
  isPlaying,
  mediaDuration,
  playbackRate
} from '../state';
import { chapterIndexAt, chapters } from './chapters';

/** Minutes of listening, or what to play to the end of. */
export type SleepAt = number | 'chapter' | 'episode';
export const SLEEP_MINUTES = [15, 30, 45, 60];

/** How long the sound takes to fade, in seconds. */
const FADE = 20;

export const sleepAt = signal<SleepAt | null>(null);
/** Seconds until it pauses, as heard: at 2x, a minute of episode is 30. */
const left = signal(0);

/** `14:32`, or nothing with no timer set. */
export const sleepClock = computed(() =>
  sleepAt.value === null ? '' : formatClock(Math.ceil(left.value))
);
/** `15m`, or `42s` in the last minute. */
export const sleepShort = computed(() => {
  if (sleepAt.value === null) {
    return '';
  }
  const seconds = Math.ceil(left.value);
  return seconds > 59 ? `${Math.ceil(seconds / 60)}m` : `${seconds}s`;
});

let media: HTMLMediaElement | null = null;
/** The volume to give back after a fade; null when not fading. */
let full: number | null = null;

function fade(share: number) {
  if (!media || (share === 1 && full === null)) {
    return;
  }
  full ??= media.volume;
  media.volume = full * share;
  if (share === 1) {
    full = null;
  }
}

/** The clock at the last look: wall time, the playhead, and whether it was playing. */
let last = { now: 0, time: 0, playing: false };
/** The chapter it is waiting to end. */
let span: { of: Array<Chapter>; end: number | null } | null = null;

export function setSleep(at: SleepAt | null) {
  fade(1);
  span = null;
  last = { now: Date.now(), time: currentTime.peek(), playing: isPlaying.peek() };
  if (typeof at === 'number') {
    left.value = at * 60;
  }
  sleepAt.value = at;
}

function chapterAt(time: number): NonNullable<typeof span> {
  const of = chapters.peek();
  return { of, end: of[chapterIndexAt(of, time) + 1]?.start ?? null };
}

function advance(at: SleepAt, time: number, playing: boolean) {
  const now = Date.now();
  const passed = last.playing ? (now - last.now) / 1000 : 0;
  const moved = time - last.time;
  last = { now, time, playing };
  const rate = playbackRate.peek();

  // Null at the end of the episode, which ends by itself (sleepsAtEnd).
  let end: number | null = null;
  if (at === 'chapter') {
    const jumped = moved < 0 || moved > passed * rate + 1;
    if (!span || span.of !== chapters.peek() || jumped) {
      span = chapterAt(time);
    }
    end = span.end;
  }
  if (typeof at === 'number') {
    // What was heard: a stall passes without moving, a seek moves without passing.
    left.value -= Math.min(passed, Math.max(0, moved / rate));
  } else {
    const duration = mediaDuration.peek() || currentEpisode.peek()?.duration || 0;
    left.value = Math.max(0, ((end ?? duration) - time) / rate);
  }
  if (!playing) {
    return;
  }
  const endsItself = typeof at !== 'number' && end === null;
  if (endsItself && !mediaDuration.peek()) {
    // Only the feed's length is known, and the file may outlast it.
    fade(1);
  } else if (left.value > 0 || endsItself) {
    fade(Math.min(1, left.value / FADE) ** 2);
  } else {
    // Silent before the sound comes back up for the next play.
    media?.pause();
    isPlaying.value = false;
    setSleep(null);
  }
}

/** Follow the media element's clock. */
export function startSleep(element: HTMLMediaElement) {
  media = element;
  effect(() => {
    const at = sleepAt.value;
    const time = currentTime.value;
    const playing = isPlaying.value;
    void chapters.value;
    void mediaDuration.value;
    if (at !== null) {
      untracked(() => advance(at, time, playing));
    }
  });
}

/** The episode has ended: whether the timer was waiting for that, so nothing plays next. */
export function sleepsAtEnd() {
  const sleeps = sleepAt.peek() === 'episode' || sleepAt.peek() === 'chapter';
  if (sleeps) {
    setSleep(null);
  }
  return sleeps;
}
