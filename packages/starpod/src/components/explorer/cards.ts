/**
 * What an episode card (Card.astro) does wherever it is listed: the home
 * page's explorer and a collection's page. Client-only.
 */
import { effect, untracked } from '@preact/signals';
import { h, render as mount } from 'preact';

import type FullPlayButton from '../FullPlayButton';
import { currentEpisode, type PlayableEpisode } from '../state';

/** The episode's playable slice, from its card (Card.astro writes it once). */
export function playableOf(li: HTMLElement): PlayableEpisode {
  const data = li.dataset;
  const title = li.querySelector('.xp-title a')!;
  return {
    audio: { src: data.audio!, type: data.audioType ?? 'audio/mpeg' },
    duration: Number(data.duration),
    episodeNumber: li.querySelector<HTMLElement>('.xp-number')!.dataset.number!,
    id: data.id!,
    image: data.thumb,
    slug: title.getAttribute('href')!.slice(1),
    title: title.textContent!.trim(),
    video: data.video
      ? { src: data.video, type: data.videoType ?? 'application/x-mpegURL' }
      : undefined
  } as PlayableEpisode;
}

/**
 * The card whose episode is loaded gets the live play control (pause, the
 * on-air levels, buffering; it marks its card current and playing). Every
 * other card's disc is plain markup until it is pressed. `changed` hears
 * which card is live, before its control is made. Returns how to stop.
 *
 * The control is handed in: this file is a chunk of its own, and importing
 * the player from here would put one more round trip before the explorer.
 */
export function keepLiveDisc(
  cards: Array<HTMLElement>,
  Control: typeof FullPlayButton,
  changed: (live: HTMLElement | null) => void
): () => void {
  const byId = new Map(cards.map((li) => [li.dataset.id, li]));
  const playOf = (li: HTMLElement) => li.querySelector<HTMLElement>('.xp-play')!;
  const resting = new Map<HTMLElement, Element>();
  let live: HTMLElement | null = null;
  const stop = effect(() => {
    const id = currentEpisode.value?.id;
    const li = (id && byId.get(id)) || null;
    if (li === live) {
      return;
    }
    untracked(() => {
      if (live) {
        const play = playOf(live);
        mount(null, play);
        play.append(resting.get(live)!);
        live.removeAttribute('data-current');
        live.removeAttribute('data-playing');
      }
      live = li;
      changed(li);
      if (li) {
        const play = playOf(li);
        const disc = play.querySelector('[data-static]');
        const focused = Boolean(disc) && disc === document.activeElement;
        if (disc) {
          resting.set(li, disc);
          disc.remove();
        }
        mount(h(Control, { episode: playableOf(li), look: 'row' }), play);
        if (focused) {
          play.querySelector('button')?.focus({ preventScroll: true });
        }
      }
    });
  });
  return () => {
    stop();
    if (live) {
      mount(null, playOf(live));
    }
  };
}
