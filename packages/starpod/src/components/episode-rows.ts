/** Episode rows outside the explorer (a person's page, a collection's): play
 * one, play them all in order, or go to one. Client-only. */
import { keepLiveDisc, playableOf } from './FullPlayButton';
import { resumePoint } from './media/position';
import { playEpisode, playInOrder, seekToEpisode } from './state';

export function startEpisodeRows() {
  const root = document.querySelector<HTMLElement>('[data-episode-rows]');
  if (!root) {
    return;
  }
  const cards = [...root.querySelectorAll<HTMLElement>('.xp-card')];

  const showProgress = (li: HTMLElement) =>
    li.style.setProperty(
      '--xp-progress',
      String(Math.min(resumePoint(li.dataset.id!) / Number(li.dataset.duration), 1) || 0)
    );
  cards.forEach(showProgress);

  // The card that is live follows the media clock instead.
  const progressOf = (li: HTMLElement) => li.querySelector<HTMLElement>('.xp-progress')!;
  let live: HTMLElement | null = null;
  const stop = keepLiveDisc(cards, (li) => {
    if (live) {
      delete progressOf(live).dataset.propsFor;
      showProgress(live);
    }
    live = li;
    if (live) {
      progressOf(live).dataset.propsFor = 'media-clock';
    }
  });
  document.addEventListener('astro:before-swap', stop, { once: true });

  root.addEventListener('click', (event) => {
    const target = event.target as Element;
    if (target.closest('[data-play-all]')) {
      playInOrder(cards.map(playableOf));
      return;
    }
    const li = target.closest<HTMLElement>('.xp-card');
    if (!li) {
      return;
    }
    const chip = target.closest<HTMLElement>('[data-seek]');
    if (chip) {
      seekToEpisode(playableOf(li), Number(chip.dataset.seek));
    } else if (target.closest('.xp-play [data-static]')) {
      playEpisode(playableOf(li));
    } else if (!target.closest('a, button')) {
      // The rest of a card goes to its episode, as its title does.
      li.querySelector<HTMLElement>('.xp-title a')!.click();
    }
  });
}
