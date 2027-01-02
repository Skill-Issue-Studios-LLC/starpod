/** A collection's page: Play all. Its rows are episode-rows.ts. Client-only. */
import { playableOf } from './FullPlayButton';
import { playInOrder } from './state';

export function startCollection() {
  const play = document.querySelector('[data-collection-play]');
  play?.addEventListener('click', () => {
    const cards = play.closest('[data-episode-rows]')!.querySelectorAll<HTMLElement>('.xp-card');
    playInOrder([...cards].map(playableOf));
  });
}
