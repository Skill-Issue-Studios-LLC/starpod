/**
 * The chapters of whatever is loaded in the player, fetched when an episode
 * loads. Client-only.
 */
import { computed, effect, signal } from '@preact/signals';

import type { Chapter } from '../../lib/chapters';
import { currentEpisode, currentTime } from '../state';

const NONE: Array<Chapter> = [];
const cache = new Map<string, Promise<Array<Chapter>>>();

function load(slug: string): Promise<Array<Chapter>> {
  let request = cache.get(slug);
  if (!request) {
    request = fetch(`/api/chapters/${slug}.json`)
      .then((response) => {
        if (!response.ok) {
          throw new Error(`chapters: ${response.status}`);
        }
        return response.json();
      })
      .then((file: { chapters: Array<{ startTime: number; title: string }> }) =>
        file.chapters.map(({ startTime, title }) => ({ start: startTime, title }))
      )
      .catch(() => {
        // Forgotten, so the next play of the episode asks again.
        cache.delete(slug);
        return NONE;
      });
    cache.set(slug, request);
  }
  return request;
}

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

effect(() => {
  const slug = currentEpisode.value?.slug;
  chapters.value = NONE;
  if (!slug) {
    return;
  }
  let left = false;
  void load(slug).then((found) => {
    if (!left) {
      chapters.value = found;
    }
  });
  return () => (left = true);
});
