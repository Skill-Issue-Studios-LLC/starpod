/**
 * The chapters of whatever is loaded in the player, fetched when an episode
 * loads. Client-only.
 */
import { computed, effect, signal } from '@preact/signals';

import type { Chapter } from '../../lib/chapters';
import { loadFile } from '../load-file';
import { currentEpisode, currentTime, isPlaying } from '../state';

const NONE: Array<Chapter> = [];

const load = (slug: string): Promise<Array<Chapter>> =>
  loadFile<{ chapters: Array<{ startTime: number; title: string }> }>(
    `/api/chapters/${slug}.json`
  )
    .then(({ chapters }) =>
      chapters.map(({ startTime, title }) => ({ start: startTime, title }))
    )
    .catch(() => NONE);

/** A seek can land a hair before the moment asked for. */
const LANDING = 0.25;

/** The index of the chapter `time` is in, or -1 before the first. */
export function chapterIndexAt(chapters: Array<Chapter>, time: number) {
  return chapters.findLastIndex(({ start }) => start <= time + LANDING);
}

export const chapters = signal(NONE);
export const currentChapter = computed<Chapter | undefined>(
  () => chapters.value[chapterIndexAt(chapters.value, currentTime.value)]
);

async function show(slug: string | undefined) {
  const found = slug ? await load(slug) : NONE;
  if (currentEpisode.peek()?.slug === slug) {
    chapters.value = found;
  }
}

effect(() => {
  const slug = currentEpisode.value?.slug;
  chapters.value = NONE;
  void show(slug);
});

// Play asks again for chapters that failed to load.
effect(() => {
  if (isPlaying.value && !chapters.peek().length) {
    void show(currentEpisode.peek()?.slug);
  }
});
