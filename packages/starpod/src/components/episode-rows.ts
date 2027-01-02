/** Episode rows outside the explorer, on a person's or a collection's page: play one, or go to it. Client-only. */
import { playableOf, startCards } from './FullPlayButton';
import { resumePoint } from './media/position';
import { seekToEpisode } from './state';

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
  const stop = startCards(root, (li) => {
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
    const chip = (event.target as Element).closest<HTMLElement>('[data-seek]');
    if (chip) {
      seekToEpisode(playableOf(chip.closest('.xp-card')!), Number(chip.dataset.seek));
    }
  });
}
