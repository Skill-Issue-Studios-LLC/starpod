import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { landSeeks } from 'starpod/src/components/media/seeks';

/** A media element whose seeks are asked for here and landed by hand. */
class Media extends EventTarget {
  asked: Array<number> = [];
  playbackRate = 1;
  seeking = false;
  loaded: [number, number] = [0, 40];
  buffered = { length: 1, start: () => this.loaded[0], end: () => this.loaded[1] };
  #time = 0;
  get currentTime() {
    return this.#time;
  }
  set currentTime(seconds: number) {
    this.asked.push(seconds);
    this.#time = seconds;
    this.seeking = true;
    this.dispatchEvent(new Event('seeking'));
  }
  land(at = this.#time) {
    this.#time = at;
    this.seeking = false;
    this.dispatchEvent(new Event('seeked'));
  }
}

describe('landSeeks', () => {
  let media: Media;
  beforeEach(() => {
    vi.useFakeTimers();
    media = new Media();
    landSeeks(media as unknown as HTMLVideoElement);
  });
  afterEach(() => vi.useRealTimers());

  it('asks again for a seek into loaded media that never ends', () => {
    media.currentTime = 0.1;
    vi.advanceTimersByTime(1000);
    expect(media.asked).toEqual([0.1, 0.1]);
    media.land();
    vi.advanceTimersByTime(10_000);
    expect(media.asked).toEqual([0.1, 0.1]);
  });

  it('waits for a seek that is still downloading, then asks once it has loaded', () => {
    media.currentTime = 200;
    vi.advanceTimersByTime(10_000);
    expect(media.asked).toEqual([200]);
    media.loaded = [195, 230];
    vi.advanceTimersByTime(1000);
    expect(media.asked).toEqual([200, 200]);
  });

  it('asks again for a seek that lands somewhere else', () => {
    media.currentTime = 35;
    media.currentTime = 0;
    media.land(8.7);
    expect(media.asked).toEqual([35, 0, 0]);
    media.land();
    expect(media.asked).toEqual([35, 0, 0]);
  });

  it('leaves alone a seek that landed and has played on since', () => {
    media.currentTime = 10;
    vi.advanceTimersByTime(900);
    media.land(10.9);
    expect(media.asked).toEqual([10]);
  });

  it('gives up on media that will not seek', () => {
    media.currentTime = 10;
    vi.advanceTimersByTime(60_000);
    expect(media.asked).toHaveLength(4);
  });
});
