import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { chapters } from 'starpod/src/components/media/chapters';
import {
  setSleep,
  sleepAt,
  sleepClock,
  sleepsAtEnd,
  sleepShort,
  startSleep
} from 'starpod/src/components/media/sleep';
import {
  currentEpisode,
  currentTime,
  isPlaying,
  mediaDuration,
  playbackRate
} from 'starpod/src/components/state';

// jsdom has no media pipeline: the clock below is moved by hand.
const media = { volume: 0.8, pause: vi.fn() };

/** Play on for `seconds` of wall time, a clock tick each quarter second. */
function listen(seconds: number, rate = 1) {
  for (let i = 0; i < seconds * 4; i++) {
    vi.advanceTimersByTime(250);
    currentTime.value += 0.25 * rate;
  }
}

beforeAll(() => startSleep(media as unknown as HTMLMediaElement));

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
  setSleep(null);
  media.volume = 0.8;
  media.pause.mockClear();
  currentEpisode.value = {
    id: 'a',
    title: 'A',
    audio: { src: 'a.mp3', type: 'audio/mpeg' },
    episodeNumber: '1'
  };
  mediaDuration.value = 3600;
  playbackRate.value = 1;
  currentTime.value = 0;
  isPlaying.value = true;
});
afterEach(() => vi.useRealTimers());

describe('a timer in minutes', () => {
  it('counts down, fades the sound, pauses, and gives the volume back', () => {
    setSleep(15);
    expect(sleepShort.value).toBe('15m');
    listen(60);
    expect(sleepClock.value).toBe('14:00');
    expect(media.volume).toBe(0.8);

    listen(13 * 60 + 50);
    expect(sleepShort.value).toBe('10s');
    expect(media.volume).toBeGreaterThan(0);
    expect(media.volume).toBeLessThan(0.4);
    media.pause.mockImplementationOnce(() => expect(media.volume).toBeLessThan(0.01));

    listen(11);
    expect(media.pause).toHaveBeenCalledOnce();
    expect(isPlaying.value).toBe(false);
    expect(sleepAt.value).toBeNull();
    expect(media.volume).toBe(0.8);
  });

  it('waits while paused', () => {
    setSleep(15);
    listen(60);
    isPlaying.value = false;
    vi.advanceTimersByTime(30 * 60_000);
    isPlaying.value = true;
    listen(1);
    expect(sleepClock.value).toBe('13:59');
  });

  it('canceled in the fade, plays on at full volume', () => {
    setSleep(15);
    listen(15 * 60 - 5);
    setSleep(null);
    expect(media.volume).toBe(0.8);
    listen(30);
    expect(media.pause).not.toHaveBeenCalled();
  });

  it('carries on into the next episode', () => {
    setSleep(15);
    expect(sleepsAtEnd()).toBe(false);
    expect(sleepAt.value).toBe(15);
  });
});

describe('the end of the chapter', () => {
  beforeEach(() => {
    chapters.value = [
      { start: 0, title: 'One' },
      { start: 100, title: 'Two' },
      { start: 300, title: 'Three' }
    ];
  });

  it('pauses as the next one starts, sooner at a faster speed', () => {
    playbackRate.value = 2;
    setSleep('chapter');
    expect(sleepClock.value).toBe('0:50');
    listen(49, 2);
    expect(media.pause).not.toHaveBeenCalled();
    listen(1, 2);
    expect(media.pause).toHaveBeenCalledOnce();
    expect(currentTime.value).toBeCloseTo(100, 0);
  });

  it('follows a seek, even onto the start of the next chapter', () => {
    setSleep('chapter');
    listen(10);
    currentTime.value = 100;
    expect(isPlaying.value).toBe(true);
    expect(sleepClock.value).toBe('3:20');
    currentTime.value = 50;
    expect(sleepClock.value).toBe('0:50');
  });

  it('in the last chapter, is the end of the episode', () => {
    currentTime.value = 3590;
    setSleep('chapter');
    listen(9);
    expect(media.volume).toBe(0.8);
    expect(sleepsAtEnd()).toBe(true);
    expect(sleepAt.value).toBeNull();
  });
});

it('at the end of the episode nothing plays next, once', () => {
  setSleep('episode');
  expect(sleepShort.value).toBe('60m');
  expect(sleepsAtEnd()).toBe(true);
  expect(sleepsAtEnd()).toBe(false);
});
