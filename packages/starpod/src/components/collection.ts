/** A collection's page: play it through, or play any one card. Client-only. */
import { keepLiveDisc, playableOf } from './explorer/cards';
import FullPlayButton from './FullPlayButton';
import { resumePoint } from './media/position';
import { playEpisode, playInOrder } from './state';

export function startCollection() {
  const root = document.querySelector<HTMLElement>('[data-collection]');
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
  const stop = keepLiveDisc(cards, FullPlayButton, (li) => {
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
    if (target.closest('[data-collection-play]')) {
      playInOrder(cards.map(playableOf));
      return;
    }
    const li = target.closest<HTMLElement>('.xp-card');
    if (!li) {
      return;
    }
    if (target.closest('.xp-play [data-static]')) {
      playEpisode(playableOf(li));
    } else if (!target.closest('a, button')) {
      // The rest of a card goes to its episode, as its title does.
      li.querySelector<HTMLElement>('.xp-title a')!.click();
    }
  });
}
