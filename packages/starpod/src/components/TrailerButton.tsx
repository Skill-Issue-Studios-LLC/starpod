import { useLayoutEffect } from 'preact/hooks';

import { startEngine } from './media/engine';
import PlayGlyph from './media/PlayGlyph';
import { currentEpisode, isPlaying, playEpisode, type PlayableEpisode } from './state';

/** Plays the show's trailer, beside the latest episode's own button. */
export default function TrailerButton({ trailer }: { trailer: PlayableEpisode }) {
  useLayoutEffect(startEngine, []);
  const playing = currentEpisode.value?.id === trailer.id && isPlaying.value;

  return (
    <button class="button-secondary" onClick={() => playEpisode(trailer)} type="button">
      <PlayGlyph playing={playing} size={18} />
      <span>{playing ? 'Pause the trailer' : 'Start with the trailer'}</span>
    </button>
  );
}
