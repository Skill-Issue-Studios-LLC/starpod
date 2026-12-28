import { act, screen } from '@testing-library/preact';
import { hydrate, render, type VNode } from 'preact';
import { afterEach, beforeEach, expect, it } from 'vitest';

import StageControls from 'starpod/src/components/media/StageControls';
import {
  currentEpisode,
  dequeue,
  enqueue,
  isBuffering,
  isPlaying,
  setMedium
} from 'starpod/src/components/state';

// The server renders a page's islands knowing nothing the visitor chose, and
// hydration keeps the attributes it wrote.
const episode = {
  id: 'ep-1',
  title: 'Video Episode',
  audio: { src: 'a.mp3', type: 'audio/mpeg' },
  video: { src: 'v.m3u8', type: 'application/x-mpegURL' },
  episodeNumber: '1',
  slug: 'video-episode'
};
let host: HTMLElement;

/**
 * The island as the server sends it (its first render, before anything has
 * mounted), hydrated once `chosen` has run.
 */
function arrive(island: VNode, chosen: () => void) {
  const server = document.createElement('div');
  render(island, server);
  host.innerHTML = server.innerHTML;
  render(null, server);
  chosen();
  act(() => hydrate(island, host));
}

beforeEach(() => document.body.append((host = document.createElement('div'))));

afterEach(() => {
  render(null, host);
  host.remove();
  currentEpisode.value = null;
  isPlaying.value = false;
  isBuffering.value = false;
  dequeue(episode.id);
  setMedium('watch');
});

it('draws a remembered Listen, and an episode already in Up next', () => {
  arrive(<StageControls episode={episode} part="actions" />, () => {
    setMedium('listen');
    enqueue(episode);
  });
  expect(screen.getByRole('radio', { name: 'Listen' })).toBeChecked();
  expect(screen.getByRole('radio', { name: 'Watch' })).not.toBeChecked();
  expect(screen.getByRole('button', { name: 'Up next' })).toHaveAttribute('aria-pressed', 'true');
});

it('says Pause, and offers no Up next, on the page of the episode that is playing', () => {
  const play = () => {
    currentEpisode.value = episode;
    isPlaying.value = true;
  };
  arrive(<StageControls episode={episode} part="overlay" />, play);
  expect(screen.getByRole('button')).toHaveAccessibleName('Pause episode 1: Video Episode');
  render(null, host);

  currentEpisode.value = null;
  arrive(<StageControls episode={episode} part="actions" />, play);
  expect(host.querySelector('[aria-pressed]')).toHaveAttribute('inert');
});

it('shows the ring on a play button whose episode is already waiting for data', () => {
  arrive(<StageControls episode={episode} part="overlay" />, () => {
    currentEpisode.value = episode;
    isPlaying.value = true;
    isBuffering.value = true;
  });
  expect(screen.getByRole('button')).toHaveAttribute('data-buffering');
});
