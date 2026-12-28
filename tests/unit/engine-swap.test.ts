import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeHlsModule, FakeMedia, settled } from './fake-media';

const LENGTH = 1000;
const episode = {
  id: 'stream',
  title: 'Stream',
  episodeNumber: '1',
  duration: LENGTH,
  audio: { src: 'https://cdn.example/stream.mp3', type: 'audio/mpeg' },
  video: { src: 'https://cdn.example/stream.m3u8', type: 'application/x-mpegURL' }
};

async function listen() {
  localStorage.clear();
  vi.resetModules();
  const media = new FakeMedia(() => LENGTH);
  const hls = new FakeHlsModule(media);
  vi.doMock('../../packages/starpod/node_modules/hls.js/dist/hls.mjs', () => ({ default: hls.default }));
  const { startEngine } = await import('starpod/src/components/media/engine');
  const state = await import('starpod/src/components/state');
  await media.within(() => startEngine());
  state.setMedium('listen');
  state.playEpisode(episode);
  return { hls, media, state };
}

let player: Awaited<ReturnType<typeof listen>>;

async function loads() {
  player.media.arrive();
  await player.media.deliver();
}

async function plays(seconds: number) {
  for (let second = 0; second < seconds; second++) {
    player.media.second();
    await player.media.deliver();
  }
}

async function videoArrives() {
  player.hls.arrive();
  await settled();
  await loads();
  expect(player.media.src).toBe(`blob:${episode.video.src}`);
}

beforeEach(async () => {
  player = await listen();
});

afterAll(() => {
  vi.doUnmock('../../packages/starpod/node_modules/hls.js/dist/hls.mjs');
  vi.restoreAllMocks();
});

describe('choosing Watch, while hls.js is still on its way', () => {
  it('pauses the audio without taking that for the listener pressing Pause', async () => {
    const { media, state } = player;
    await loads();
    await plays(100);

    state.setMedium('watch');
    await media.deliver();
    expect(media.paused).toBe(true);
    expect(state.isPlaying.value).toBe(true);

    await videoArrives();
    expect(media.paused).toBe(false);
    expect(Math.round(media.time)).toBe(100);
  });

  it('does not start the audio it replaced, should that load only now', async () => {
    const { media, state } = player;

    state.setMedium('watch');
    await loads();
    expect(media.src).toBe(episode.audio.src);
    expect(media.paused).toBe(true);
    expect(state.isPlaying.value).toBe(true);

    await videoArrives();
    expect(media.paused).toBe(false);
  });
});

describe('going from an hls.js video to another episode', () => {
  const next = {
    ...episode,
    id: 'next',
    audio: { src: 'https://cdn.example/next.mp3', type: 'audio/mpeg' },
    video: undefined
  };

  async function watchThenPlayNext(emptiesCurrentSrc: boolean) {
    const { media, state } = player;
    media.emptiesCurrentSrc = emptiesCurrentSrc;
    state.setMedium('watch');
    await videoArrives();
    expect(media.paused).toBe(false);

    state.playEpisode(next);
    expect(media.src).toBe(next.audio.src);
  }

  it('asks for play at once in Firefox, where nothing is left to replace', async () => {
    await watchThenPlayNext(true);
    expect(player.media.paused).toBe(false);

    await loads();
    expect(player.media.paused).toBe(false);
  });

  it('asks for play once the episode is ready elsewhere', async () => {
    await watchThenPlayNext(false);
    expect(player.media.paused).toBe(true);

    await loads();
    expect(player.media.paused).toBe(false);
  });
});
