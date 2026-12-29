import { useLayoutEffect } from 'preact/hooks';

import { startEngine } from './media/engine';
import PlayGlyph from './media/PlayGlyph';
import { currentEpisode, isPlaying, playEpisode, type PlayableEpisode } from './state';

/** Plays the show's trailer: a quiet link in the line above the latest episode. */
export default function TrailerButton({ trailer }: { trailer: PlayableEpisode }) {
  useLayoutEffect(startEngine, []);
  const playing = currentEpisode.value?.id === trailer.id && isPlaying.value;

  return (
    <button
      class="relative -my-1 flex cursor-pointer items-center gap-1 py-1 text-muted transition-colors hover:text-ink pointer-coarse:after:absolute pointer-coarse:after:-inset-x-2 pointer-coarse:after:-inset-y-2"
      onClick={() => playEpisode(trailer)}
      type="button"
    >
      <PlayGlyph playing={playing} size={12} />
      <span class="underline underline-offset-3">
        {playing ? 'Pause the trailer' : 'Start with the trailer'}
      </span>
    </button>
  );
}
