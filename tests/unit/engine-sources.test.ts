import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// A stand-in hls.js that attaches a stream to the element it is given.
vi.mock('../../packages/starpod/node_modules/hls.js/dist/hls.mjs', () => {
  class FakeHls {
    static Events = { ERROR: 'hlsError' };
    static isSupported = () => true;
    on() {}
    loadSource() {}
    attachMedia(media: HTMLMediaElement) {
      media.setAttribute('src', 'blob:stream');
    }
    destroy() {}
  }
  return { default: FakeHls };
});

import { seek, setRate, skip, startEngine } from 'starpod/src/components/media/engine';
import { clip, offered, offerMoment } from 'starpod/src/components/media/linked';
import { HEARD_PREFIX, POSITION_PREFIX } from 'starpod/src/components/media/position';
import {
  anchorPositioning,
  currentEpisode,
  currentTime,
  dequeue,
  enqueue,
  failure as unloaded,
  isPlaying,
  miniClosed,
  playEpisode,
  preferredMedium,
  savedPlace,
  seekTo,
  seekToEpisode,
  setMedium
} from 'starpod/src/components/state';

const episode = (id: string, video: false | 'hls' | 'mp4' | true = false) => ({
  id,
  title: id,
  audio: { src: `https://cdn.example/${id}.mp3`, type: 'audio/mpeg' },
  ...(video === 'mp4'
    ? { video: { src: `https://cdn.example/${id}.mp4`, type: 'video/mp4' } }
    : video
      ? { video: { src: `https://cdn.example/${id}.m3u8`, type: 'application/x-mpegURL' } }
      : {}),
  episodeNumber: '1'
});

// The OS media controls (lock screen, Control Center), as the engine registers them.
const sessionActions = new Map<string, (details: { seekTime?: number }) => void>();

// jsdom has no media pipeline: the element below plays along by hand.
let video: HTMLVideoElement;
let time = 0;
let ready = 0;
let failure: { code: number } | null = null;
let paused = true;
let ended = false;
let length = NaN;
const load = vi.fn(() => {
  failure = null;
  ready = 0;
});
const play = vi.fn(() => {
  paused = false;
  return Promise.resolve();
});

beforeAll(() => {
  Object.defineProperty(navigator, 'mediaSession', {
    configurable: true,
    value: {
      metadata: null,
      setActionHandler: (action: string, handler: (details: { seekTime?: number }) => void) =>
        sessionActions.set(action, handler),
      setPositionState: () => {}
    }
  });
  vi.stubGlobal(
    'MediaMetadata',
    class {
      constructor(init: object) {
        Object.assign(this, init);
      }
    }
  );
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(load);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(play);
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {
    paused = true;
  });
  const make = document.createElement.bind(document);
  const spy = vi.spyOn(document, 'createElement').mockImplementation((tag: string, options?: ElementCreationOptions) => {
    const element = make(tag, options);
    if (tag === 'video') {
      video = element as HTMLVideoElement;
      Object.defineProperties(video, {
        currentSrc: { get: () => video.getAttribute('src') ?? '' },
        currentTime: { get: () => time, set: (value: number) => (time = value) },
        duration: { get: () => length },
        ended: { get: () => ended },
        paused: { get: () => paused },
        readyState: { get: () => ready },
        error: { get: () => failure }
      });
    }
    return element;
  });
  startEngine();
  spy.mockRestore();
});

afterAll(() => vi.restoreAllMocks());

beforeEach(() => {
  setMedium('listen');
  isPlaying.value = false;
  ended = false;
  length = NaN;
});

function arrive() {
  ready = 1;
  video.dispatchEvent(new Event('loadedmetadata'));
}

function fail() {
  failure = { code: 4 };
  video.dispatchEvent(new Event('error'));
}

describe('the engine', () => {
  it('plays an MP3 without asking for CORS, and a video with it', async () => {
    currentEpisode.value = episode('cors-audio');
    expect(video.getAttribute('src')).toBe('https://cdn.example/cors-audio.mp3');
    expect(video.hasAttribute('crossorigin')).toBe(false);

    setMedium('watch');
    currentEpisode.value = episode('cors-video', true);
    await vi.waitFor(() => expect(video.getAttribute('src')).toBe('blob:stream'));
    expect(video.crossOrigin).toBe('anonymous');
  });

  it("gives the system's player the chapters once they are known", async () => {
    vi.stubGlobal('fetch', async () =>
      Response.json({ chapters: [{ startTime: 0, title: 'One' }, { startTime: 60, title: 'Two' }] })
    );
    currentEpisode.value = { ...episode('chaptered'), slug: 'chaptered' };
    await vi.waitFor(() =>
      expect(navigator.mediaSession.metadata).toMatchObject({
        title: 'chaptered',
        chapterInfo: [
          { startTime: 0, title: 'One' },
          { startTime: 60, title: 'Two' }
        ]
      })
    );
    // The next episode does not inherit them.
    currentEpisode.value = episode('unchaptered');
    expect(navigator.mediaSession.metadata).toMatchObject({ title: 'unchaptered', chapterInfo: [] });
  });

  it('loads a source that ran out of retries again on the next Play, where it stopped', () => {
    currentEpisode.value = episode('retry');
    isPlaying.value = true;
    arrive();
    time = 64;
    fail();
    time = 0;
    arrive();
    expect(time).toBe(64);
    fail();
    expect(isPlaying.value).toBe(false);

    const loads = load.mock.calls.length;
    isPlaying.value = true;
    expect(load.mock.calls.length).toBe(loads + 1);
    expect(video.getAttribute('src')).toBe('https://cdn.example/retry.mp3');
    arrive();
    expect(time).toBe(64);
    expect(isPlaying.value).toBe(true);
  });

  it('loads a source that ran out of retries from where the listener scrubbed to', () => {
    currentEpisode.value = episode('retry-scrub');
    isPlaying.value = true;
    arrive();
    time = 64;
    fail();
    arrive();
    fail();
    seek(300);
    isPlaying.value = true;
    time = 0;
    arrive();
    expect(time).toBe(300);
  });

  it('holds a Pause made while the next source loads', () => {
    currentEpisode.value = episode('pause-a');
    isPlaying.value = true;
    arrive();
    currentEpisode.value = episode('pause-b');
    isPlaying.value = false;
    const plays = play.mock.calls.length;
    arrive();
    expect(play.mock.calls.length).toBe(plays);
    expect(isPlaying.value).toBe(false);
  });

  it('shows the last place saved once stopped, though no pause event will come', () => {
    currentEpisode.value = episode('place', 'mp4');
    isPlaying.value = true;
    arrive();
    time = 64;
    video.dispatchEvent(new Event('seeked'));
    expect(localStorage.getItem(POSITION_PREFIX + 'place')).toBe('64');
    expect(savedPlace.value?.id).not.toBe('place');

    // The next source is loading: the element is paused already.
    ready = 0;
    setMedium('watch');
    isPlaying.value = false;
    expect(savedPlace.value).toEqual({ id: 'place', seconds: 64 });
  });

  it("doesn't save a source being reset as the next episode's progress", () => {
    localStorage.setItem(POSITION_PREFIX + 'resume-b', '754');
    currentEpisode.value = episode('resume-a');
    isPlaying.value = true;
    arrive();
    time = 120;
    video.dispatchEvent(new Event('timeupdate'));

    currentEpisode.value = episode('resume-b');
    time = 0;
    video.dispatchEvent(new Event('timeupdate'));
    expect(localStorage.getItem(POSITION_PREFIX + 'resume-b')).toBe('754');
    arrive();
    expect(time).toBe(754);
  });

  it('shows where a source will start while it loads, not the 0 it reads', () => {
    localStorage.setItem(POSITION_PREFIX + 'clock-b', '754');
    currentEpisode.value = episode('clock-a', 'mp4');
    arrive();
    time = 120;
    video.dispatchEvent(new Event('timeupdate'));
    expect(currentTime.value).toBe(120);
    const reset = () => {
      time = 0;
      video.dispatchEvent(new Event('timeupdate'));
      video.dispatchEvent(new Event('seeking'));
    };

    // (A new src empties the element at once.)
    ready = 0;
    setMedium('watch');
    reset();
    expect(currentTime.value).toBe(120);
    arrive();

    currentEpisode.value = episode('clock-b');
    expect(currentTime.value).toBe(754);
    reset();
    expect(currentTime.value).toBe(754);
    arrive();
    video.dispatchEvent(new Event('timeupdate'));
    expect(currentTime.value).toBe(754);
  });

  it("drops a seek for one episode when another is chosen before it's ready", () => {
    currentEpisode.value = episode('seek-a');
    seekTo.value = 300;
    currentEpisode.value = episode('seek-b');
    time = 0;
    arrive();
    expect(time).toBe(0);
    expect(seekTo.value).toBe(null);
  });

  it('applies a seek once its own episode is ready', () => {
    currentEpisode.value = episode('seek-c');
    seekTo.value = 95;
    expect(time).not.toBe(95);
    arrive();
    expect(time).toBe(95);
    expect(isPlaying.value).toBe(true);
  });

  // Safari refuses a play() that comes later than the tap that asked for it.
  it('plays from a chosen moment within the tap, before the episode has loaded', () => {
    localStorage.setItem(POSITION_PREFIX + 'tap', '754');
    video.removeAttribute('src');
    ready = 0;
    const plays = play.mock.calls.length;
    seekToEpisode(episode('tap'), 740);
    expect(play.mock.calls.length).toBe(plays + 1);
    expect(currentTime.value).toBe(740);
    arrive();
    expect(time).toBe(740);
  });

  it('loads a source that ran out of retries again where the listener chose to play from', () => {
    currentEpisode.value = episode('retry-chosen');
    isPlaying.value = true;
    arrive();
    time = 64;
    fail();
    arrive();
    fail();
    expect(isPlaying.value).toBe(false);

    const loads = load.mock.calls.length;
    seekToEpisode(episode('retry-chosen'), 150);
    expect(load.mock.calls.length).toBe(loads + 1);
    time = 0;
    arrive();
    expect(time).toBe(150);
    expect(isPlaying.value).toBe(true);
  });

  it('plays a video from a host without CORS by asking again without it', () => {
    setMedium('watch');
    currentEpisode.value = episode('no-cors', 'mp4');
    isPlaying.value = true;
    expect(video.crossOrigin).toBe('anonymous');
    fail();
    expect(video.getAttribute('src')).toBe('https://cdn.example/no-cors.mp4');
    expect(video.hasAttribute('crossorigin')).toBe(false);
    expect(isPlaying.value).toBe(true);
    // The retry is still there for a real failure after that.
    arrive();
    fail();
    expect(video.getAttribute('src')).toBe('https://cdn.example/no-cors.mp4');
    expect(isPlaying.value).toBe(true);
  });

  it('keeps the chosen speed through a new source', () => {
    setRate(1.5);
    expect(video.defaultPlaybackRate).toBe(1.5);
    expect(video.playbackRate).toBe(1.5);
    expect(localStorage.getItem('starpod:rate')).toBe('1.5');
    setRate(1);
  });

  it('seeks from the lock screen without pressing Play', () => {
    currentEpisode.value = episode('lock-seek');
    arrive();
    sessionActions.get('seekto')!({ seekTime: 42 });
    expect(time).toBe(42);
    expect(isPlaying.value).toBe(false);
  });

  it('holds a retry through the reload, after earlier episode switches', () => {
    currentEpisode.value = episode('swap-a');
    isPlaying.value = true;
    arrive();
    currentEpisode.value = episode('swap-b');
    arrive();
    fail();
    // A new source clears the error; the reload's pause is not the visitor's.
    failure = null;
    video.dispatchEvent(new Event('pause'));
    expect(isPlaying.value).toBe(true);
  });

  it('holds a Pause pressed before the browser says it is playing', () => {
    currentEpisode.value = episode('quick-pause');
    arrive();
    isPlaying.value = true;
    isPlaying.value = false;
    const plays = play.mock.calls.length;
    // The browser queues both events, and delivers them late and in order.
    video.dispatchEvent(new Event('play'));
    video.dispatchEvent(new Event('pause'));
    expect(isPlaying.value).toBe(false);
    expect(play.mock.calls.length).toBe(plays);
  });

  it('saves the place at once on pause', () => {
    currentEpisode.value = episode('pause-save');
    isPlaying.value = true;
    arrive();
    time = 103;
    video.dispatchEvent(new Event('pause'));
    expect(localStorage.getItem(POSITION_PREFIX + 'pause-save')).toBe('103');
  });

  it('marks an episode heard as soon as it plays, before its place moves', () => {
    localStorage.setItem(POSITION_PREFIX + 'heard-a', '754');
    localStorage.setItem(HEARD_PREFIX + 'heard-a', '754@1');
    currentEpisode.value = episode('heard-a');
    isPlaying.value = true;
    arrive();
    video.dispatchEvent(new Event('playing'));
    const [place, time] = localStorage.getItem(HEARD_PREFIX + 'heard-a')!.split('@');
    expect(place).toBe('754');
    expect(Date.now() - Number(time)).toBeLessThan(5000);
  });

  it('starts the video where the audio got to when Watch is chosen', async () => {
    currentEpisode.value = episode('to-watch', true);
    isPlaying.value = true;
    arrive();
    time = 100;
    setMedium('watch');
    // The MP3 plays on while hls.js loads, unless it was stopped.
    if (!paused) {
      time = 130;
    }
    const heard = time;
    await vi.waitFor(() => expect(video.getAttribute('src')).toBe('blob:stream'));
    arrive();
    expect(time).toBe(heard);
  });

  it('keeps a scrub made while loading when Watch is chosen before it is ready', async () => {
    currentEpisode.value = episode('scrub-watch', true);
    time = 0;
    seek(600);
    setMedium('watch');
    await vi.waitFor(() => expect(video.getAttribute('src')).toBe('blob:stream'));
    arrive();
    expect(time).toBe(600);
  });

  it('keeps a skip made while the next episode loads', () => {
    localStorage.setItem(POSITION_PREFIX + 'skip-b', '200');
    currentEpisode.value = episode('skip-a');
    arrive();
    time = 50;
    currentEpisode.value = episode('skip-b');
    time = 0;
    skip(30);
    arrive();
    expect(time).toBe(230);
    expect(isPlaying.value).toBe(false);
  });

  it('skips no further than the end the player shows while an episode loads', () => {
    localStorage.setItem(POSITION_PREFIX + 'end-b', '298');
    currentEpisode.value = { ...episode('end-b'), duration: 300 };
    expect(currentTime.value).toBe(298);
    skip(5);
    expect(currentTime.value).toBe(300);
    skip(-5);
    expect(currentTime.value).toBe(295);
  });

  it('keeps a scrub made while the next episode loads', () => {
    localStorage.setItem(POSITION_PREFIX + 'scrub-b', '200');
    currentEpisode.value = episode('scrub-a');
    arrive();
    currentEpisode.value = episode('scrub-b');
    time = 0;
    seek(600);
    arrive();
    expect(time).toBe(600);
    expect(isPlaying.value).toBe(false);
  });

  describe('a source that will not load', () => {
    const src = () => video.getAttribute('src');

    /** The video fails for good: without CORS too, and once more. */
    const loseVideo = (id: string) => {
      setMedium('watch');
      playEpisode(episode(id, 'mp4'));
      time = 0;
      fail();
      fail();
      fail();
    };

    it("plays the audio from the same place when it was the video's, for that episode only", () => {
      localStorage.setItem(POSITION_PREFIX + 'lost-video', '120');
      loseVideo('lost-video');
      expect(unloaded.value).toEqual({ id: 'lost-video', of: 'video' });
      expect(src()).toBe('https://cdn.example/lost-video.mp3');
      expect(preferredMedium.value).toBe('listen');
      expect(localStorage.getItem('starpod:medium')).toBe('watch');
      time = 0;
      arrive();
      expect(time).toBe(120);
      expect(isPlaying.value).toBe(true);

      playEpisode(episode('next-video', 'mp4'));
      expect(unloaded.value).toBe(null);
      expect(preferredMedium.value).toBe('watch');
      expect(src()).toBe('https://cdn.example/next-video.mp4');
    });

    it('tries the video again when Watch is chosen, and lets Listen be a choice', () => {
      loseVideo('watch-again');
      arrive();
      setMedium('watch');
      expect(src()).toBe('https://cdn.example/watch-again.mp4');
      expect(unloaded.value).toBe(null);

      loseVideo('listen-then');
      setMedium('listen');
      expect(unloaded.value).toBe(null);
      expect(localStorage.getItem('starpod:medium')).toBe('listen');
      expect(src()).toBe('https://cdn.example/listen-then.mp3');
    });

    it('stops when the audio fails as well, and Play starts over with the video', () => {
      loseVideo('all-lost');
      fail();
      expect(unloaded.value).toEqual({ id: 'all-lost', of: 'episode' });
      expect(isPlaying.value).toBe(false);
      const loads = load.mock.calls.length;
      isPlaying.value = true;
      expect(load.mock.calls.length).toBe(loads + 1);
      expect(unloaded.value).toBe(null);
      expect(src()).toBe('https://cdn.example/all-lost.mp4');
      arrive();
      expect(isPlaying.value).toBe(true);
    });

    it('gives up on a source that takes long to fail, rather than reloading it for ever', () => {
      vi.useFakeTimers({ toFake: ['Date'] });
      playEpisode(episode('slow-fail'));
      fail();
      vi.advanceTimersByTime(30_000);
      fail();
      vi.useRealTimers();
      expect(unloaded.value?.of).toBe('episode');
    });

    it('says nothing of a refused autoplay, a switch or a pause', async () => {
      const refuse = async (name: string) => {
        play.mockImplementationOnce(() => Promise.reject(new DOMException('', name)));
        isPlaying.value = true;
        await Promise.resolve();
        await Promise.resolve();
      };
      playEpisode(episode('refused'));
      arrive();
      isPlaying.value = false;
      await refuse('NotAllowedError');
      expect(isPlaying.value).toBe(false);
      await refuse('AbortError');
      expect(isPlaying.value).toBe(true);
      failure = { code: 1 };
      video.dispatchEvent(new Event('error'));
      failure = null;
      isPlaying.value = false;
      expect(unloaded.value).toBe(null);
    });

    it('leaves a play() the failed source refused to its error event', async () => {
      play.mockImplementationOnce(() => {
        failure = { code: 4 };
        return Promise.reject(new DOMException('', 'NotSupportedError'));
      });
      playEpisode(episode('refused-first'));
      arrive();
      await Promise.resolve();
      await Promise.resolve();
      expect(isPlaying.value).toBe(true);
      fail();
      expect(isPlaying.value).toBe(true);
    });
  });

  describe("a link's moment", () => {
    const saved = (id: string) => localStorage.getItem(POSITION_PREFIX + id);
    const tick = (seconds: number) => {
      time = seconds;
      video.dispatchEvent(new Event('timeupdate'));
    };
    const go = (seconds: number) => {
      time = seconds;
      video.dispatchEvent(new Event('seeking'));
    };
    /** The router brings in the page at a moment's link, as the visitor went there. */
    const link = (
      id: string,
      moment: { start: number; end?: number },
      navigationType: 'push' | 'traverse' = 'push'
    ) => {
      document.dispatchEvent(Object.assign(new Event('astro:before-swap'), { navigationType }));
      history.replaceState(null, '', `/${id}?t=${moment.start}`);
      return offerMoment(id, moment);
    };

    it('is where Play starts, over the saved place, which waits until then', () => {
      localStorage.setItem(POSITION_PREFIX + 'link-a', '200');
      link('link-a', { start: 95 });
      expect(saved('link-a')).toBe('200');
      playEpisode(episode('link-a'));
      arrive();
      expect(time).toBe(95);
      expect(offered.value).toBe(null);
      tick(101);
      expect(saved('link-a')).toBe('101');
    });

    it('is where a paused episode goes on Play from any control', () => {
      currentEpisode.value = episode('link-paused');
      arrive();
      go(200);
      link('link-paused', { start: 95 });
      expect(time).toBe(200);
      isPlaying.value = true;
      expect(time).toBe(95);
    });

    it('plays a clip to its end and pauses; Play goes on past it', () => {
      link('clip-a', { start: 95, end: 130 });
      playEpisode(episode('clip-a'));
      arrive();
      tick(129.9);
      expect(isPlaying.value).toBe(true);
      tick(130.1);
      expect(isPlaying.value).toBe(false);
      expect(clip.value?.phase).toBe('over');
      isPlaying.value = true;
      tick(131);
      expect(isPlaying.value).toBe(true);
      expect(clip.value).toBe(null);
    });

    it('lets go of a clip once the listener seeks out of it, not within it', () => {
      link('clip-b', { start: 95, end: 130 });
      playEpisode(episode('clip-b'));
      arrive();
      go(110);
      expect(clip.value?.phase).toBe('playing');
      go(200);
      expect(clip.value).toBe(null);
      tick(201);
      expect(isPlaying.value).toBe(true);
    });

    it('gives way to a transcript line chosen instead', () => {
      link('clip-c', { start: 95, end: 130 });
      currentEpisode.value = episode('clip-c');
      seekTo.value = 10;
      arrive();
      expect(time).toBe(10);
      expect(clip.value).toBe(null);
    });

    it('waits while another episode plays, and a clip ends with its episode', () => {
      link('clip-d', { start: 95, end: 130 });
      playEpisode(episode('other'));
      expect(offered.value?.id).toBe('clip-d');
      playEpisode(episode('clip-d'));
      expect(clip.value?.phase).toBe('playing');
      playEpisode(episode('other'));
      expect(clip.value).toBe(null);
    });

    it('is not offered again on going back to a page that has played it', () => {
      link('link-back', { start: 95 });
      playEpisode(episode('link-back'));
      playEpisode(episode('other'));
      expect(link('link-back', { start: 95 }, 'traverse')).toBeUndefined();
      expect(offered.value).toBe(null);
      link('link-back', { start: 95 });
      expect(offered.value?.id).toBe('link-back');
    });

    it('is offered on going back when it was never played, unless its episode is playing', () => {
      link('link-unplayed', { start: 95 })!();
      link('link-unplayed', { start: 95 }, 'traverse')!();
      playEpisode(episode('link-unplayed'));
      expect(link('link-unplayed', { start: 95 }, 'traverse')).toBeUndefined();
      expect(link('link-unplayed', { start: 95 })).toBeDefined();
    });

    it('leaves the saved place alone for as long as its clip lasts', () => {
      localStorage.setItem(POSITION_PREFIX + 'clip-e', '754');
      link('clip-e', { start: 95, end: 130 });
      playEpisode(episode('clip-e'));
      arrive();
      video.dispatchEvent(new Event('playing'));
      tick(110);
      video.dispatchEvent(new Event('pause'));
      go(100);
      video.dispatchEvent(new Event('seeked'));
      isPlaying.value = true;
      tick(130.1);
      video.dispatchEvent(new Event('pause'));
      window.dispatchEvent(new Event('pagehide'));
      expect(saved('clip-e')).toBe('754');
      expect(localStorage.getItem(HEARD_PREFIX + 'clip-e')).toBe(null);

      isPlaying.value = true;
      tick(140);
      expect(saved('clip-e')).toBe('140');
      expect(localStorage.getItem(HEARD_PREFIX + 'clip-e')).not.toBe(null);
    });

    it('leaves the saved place alone until Play at its end gets past it', () => {
      localStorage.setItem(POSITION_PREFIX + 'clip-o', '754');
      link('clip-o', { start: 95, end: 130 });
      playEpisode(episode('clip-o'));
      arrive();
      tick(130);
      expect(clip.value?.phase).toBe('over');
      isPlaying.value = true;
      isPlaying.value = false;
      video.dispatchEvent(new Event('pause'));
      expect(saved('clip-o')).toBe('754');

      isPlaying.value = true;
      tick(131);
      expect(saved('clip-o')).toBe('131');
    });

    it('leaves a place another tab saved alone, once paused', () => {
      playEpisode(episode('two-tabs'));
      arrive();
      tick(64);
      video.pause();
      video.dispatchEvent(new Event('pause'));
      expect(saved('two-tabs')).toBe('64');
      localStorage.setItem(POSITION_PREFIX + 'two-tabs', '200');
      // WebKit's clock settles after the event.
      go(64.01);
      window.dispatchEvent(new Event('pagehide'));
      expect(saved('two-tabs')).toBe('200');

      isPlaying.value = true;
      go(64.5);
      window.dispatchEvent(new Event('pagehide'));
      expect(saved('two-tabs'), 'playing, this is the newer place').toBe('64');
    });

    it('stops a clip that runs to the end of the episode, and keeps the saved place', () => {
      localStorage.setItem(POSITION_PREFIX + 'clip-f', '754');
      enqueue(episode('after-clip-f'));
      link('clip-f', { start: 95, end: 130 });
      playEpisode(episode('clip-f'));
      arrive();
      tick(129);
      video.dispatchEvent(new Event('ended'));
      expect(clip.value?.phase).toBe('over');
      expect(isPlaying.value).toBe(false);
      expect(currentEpisode.value?.id).toBe('clip-f');
      expect(saved('clip-f')).toBe('754');
      dequeue('after-clip-f');
    });

    it('keeps its clip, and the saved place, while the page of another link waits', () => {
      localStorage.setItem(POSITION_PREFIX + 'clip-g', '754');
      link('clip-g', { start: 95, end: 130 });
      playEpisode(episode('clip-g'));
      arrive();
      const withdraw = link('link-h', { start: 20 })!;
      tick(110);
      expect(saved('clip-g')).toBe('754');
      withdraw();
      link('link-h', { start: 20 });
      tick(130.1);
      expect(isPlaying.value).toBe(false);
      expect(saved('clip-g')).toBe('754');

      playEpisode(episode('link-h'));
      arrive();
      expect(time).toBe(20);
      expect(saved('clip-g')).toBe('754');
    });

    it('lets go of a clip once the listener scrubs out of it while it loads', () => {
      link('clip-i', { start: 95, end: 130 });
      playEpisode(episode('clip-i'));
      time = 0;
      seek(0);
      arrive();
      expect(time).toBe(0);
      tick(131);
      expect(isPlaying.value).toBe(true);
      expect(saved('clip-i')).toBe('131');
    });

    it('is where Play loads a source again that ran out of retries', () => {
      currentEpisode.value = episode('link-failed');
      isPlaying.value = true;
      arrive();
      tick(64);
      fail();
      arrive();
      fail();
      expect(isPlaying.value).toBe(false);
      link('link-failed', { start: 95, end: 130 });
      isPlaying.value = true;
      arrive();
      expect(time).toBe(95);
      tick(130.1);
      expect(isPlaying.value).toBe(false);
      expect(saved('link-failed')).toBe('64');
    });

    describe('once its source ran out of retries', () => {
      const giveUp = () => {
        fail();
        fail();
        expect(isPlaying.value).toBe(false);
        time = 0;
      };

      it('still waits after Watch or Listen is chosen, which goes on where it stopped', () => {
        currentEpisode.value = episode('failed-medium', 'mp4');
        isPlaying.value = true;
        arrive();
        tick(200);
        giveUp();
        link('failed-medium', { start: 95, end: 130 });
        setMedium('watch');
        expect(offered.value?.id).toBe('failed-medium');
        expect(clip.value).toBe(null);
        arrive();
        expect(time).toBe(200);
        isPlaying.value = true;
        expect(time).toBe(95);
      });

      it('is where Watch or Listen goes on, once it was taken up', () => {
        localStorage.setItem(POSITION_PREFIX + 'failed-clip', '754');
        link('failed-clip', { start: 95, end: 130 });
        playEpisode(episode('failed-clip', 'mp4'));
        time = 0;
        giveUp();
        setMedium('watch');
        arrive();
        expect(time).toBe(95);
        isPlaying.value = true;
        tick(110);
        expect(isPlaying.value).toBe(true);
        expect(saved('failed-clip')).toBe('754');
      });
    });

    it("gives way to a seek with the browser's own controls", () => {
      currentEpisode.value = episode('link-native');
      arrive();
      link('link-native', { start: 95 });
      go(200);
      isPlaying.value = true;
      expect(time).toBe(200);
    });

    it('still waits after Watch or Listen is chosen', () => {
      currentEpisode.value = episode('link-medium', 'mp4');
      isPlaying.value = true;
      arrive();
      tick(200);
      isPlaying.value = false;
      link('link-medium', { start: 95 });
      // (A new src empties the element at once.)
      ready = 0;
      setMedium('watch');
      time = 0;
      arrive();
      go(time);
      expect(time).toBe(200);
      isPlaying.value = true;
      expect(time).toBe(95);
    });

    it('stays stopped, the saved place kept, when Watch or Listen is chosen at its end', () => {
      localStorage.setItem(POSITION_PREFIX + 'clip-k', '754');
      link('clip-k', { start: 95, end: 130 });
      playEpisode(episode('clip-k', 'mp4'));
      arrive();
      tick(130.1);
      expect(clip.value?.phase).toBe('over');
      ready = 0;
      setMedium('watch');
      time = 0;
      arrive();
      go(time);
      video.dispatchEvent(new Event('seeked'));
      expect(time).toBe(130.1);
      expect(clip.value?.phase).toBe('over');
      expect(saved('clip-k')).toBe('754');
    });

    for (const [how, again] of [
      ['a source that failed is loaded again', fail],
      [
        'Watch or Listen is chosen',
        () => {
          ready = 0;
          setMedium('watch');
        }
      ]
    ] as const) {
      it(`gives way to the saved place when the file has no such time, though ${how} first`, () => {
        const id = `link-short-${how.length}`;
        localStorage.setItem(POSITION_PREFIX + id, '40');
        link(id, { start: 95, end: 130 });
        playEpisode(episode(id, 'mp4'));
        time = 0;
        again();
        length = 60;
        arrive();
        expect(time).toBe(40);
        expect(clip.value).toBe(null);
      });
    }

    it('is not taken for a seek to the same time in the next episode, whose file is short', () => {
      localStorage.setItem(POSITION_PREFIX + 'short-next', '40');
      link('link-before', { start: 95 });
      playEpisode(episode('link-before'));
      arrive();
      playEpisode(episode('short-next'));
      time = 0;
      seek(95);
      length = 60;
      arrive();
      // (The browser takes it to the end of the file.)
      expect(time).toBe(95);
    });

    it('gives way to the saved place when a file still loading at Play has no such time', () => {
      localStorage.setItem(POSITION_PREFIX + 'link-short', '40');
      currentEpisode.value = episode('link-short');
      link('link-short', { start: 95, end: 130 });
      isPlaying.value = true;
      time = 0;
      length = 60;
      arrive();
      expect(time).toBe(40);
      expect(clip.value).toBe(null);
    });

    it('is not where Up next starts its episode, which nobody pressed Play on there', () => {
      localStorage.setItem(POSITION_PREFIX + 'link-queued', '754');
      playEpisode(episode('before-link-queued'));
      arrive();
      enqueue(episode('link-queued'));
      link('link-queued', { start: 95, end: 130 });
      video.dispatchEvent(new Event('ended'));
      expect(currentEpisode.value?.id).toBe('link-queued');
      time = 0;
      arrive();
      expect(time).toBe(754);
      expect(clip.value).toBe(null);
      isPlaying.value = false;
      isPlaying.value = true;
      expect(time, 'nor where a pause goes on').toBe(754);
    });

    it('is not taken over by a transcript line chosen before another episode', () => {
      localStorage.setItem(POSITION_PREFIX + 'clip-l', '754');
      currentEpisode.value = episode('clip-l');
      seekTo.value = 300;
      playEpisode(episode('other'));
      link('clip-l', { start: 95, end: 130 });
      playEpisode(episode('clip-l'));
      time = 0;
      arrive();
      expect(time).toBe(95);
      expect(clip.value?.phase).toBe('playing');
      expect(saved('clip-l')).toBe('754');
    });

    it('is let run on into Up next, the saved place kept when the file ends no later', () => {
      for (const end of [130, 129]) {
        const id = `clip-j-${end}`;
        localStorage.setItem(POSITION_PREFIX + id, '40');
        enqueue(episode(`after-${id}`));
        link(id, { start: 95, end });
        playEpisode(episode(id));
        arrive();
        clip.value = { ...clip.value!, phase: 'through' };
        tick(110);
        expect(saved(id)).toBe('40');
        tick(129);
        video.dispatchEvent(new Event('ended'));
        expect(saved(id)).toBe('40');
        expect(currentEpisode.value?.id).toBe(`after-${id}`);
      }
    });

    it('goes on from the saved place on Play, once let run on to the end of the file', () => {
      localStorage.setItem(POSITION_PREFIX + 'clip-m', '40');
      link('clip-m', { start: 95, end: 130 });
      playEpisode(episode('clip-m'));
      arrive();
      clip.value = { ...clip.value!, phase: 'through' };
      tick(129);
      ended = true;
      video.dispatchEvent(new Event('ended'));
      expect(isPlaying.value).toBe(false);
      isPlaying.value = true;
      expect(time).toBe(40);
    });

    it('ends like any episode once playback has passed its end', () => {
      localStorage.setItem(POSITION_PREFIX + 'clip-n', '754');
      link('clip-n', { start: 95, end: 130 });
      playEpisode(episode('clip-n'));
      arrive();
      clip.value = { ...clip.value!, phase: 'through' };
      tick(131);
      video.dispatchEvent(new Event('ended'));
      expect(saved('clip-n')).toBe('0');
    });

    it('is where a video starts whose host has to be asked again without CORS', () => {
      setMedium('watch');
      localStorage.setItem(POSITION_PREFIX + 'link-cors', '754');
      link('link-cors', { start: 95 });
      playEpisode(episode('link-cors', 'mp4'));
      time = 0;
      fail();
      arrive();
      expect(time).toBe(95);
    });
  });

  it('places the picture without a flight where the player has no anchor positioning', () => {
    const css = Object.getOwnPropertyDescriptor(globalThis, 'CSS');
    // The browser's own check would say yes; the player's homes say no.
    Object.defineProperty(globalThis, 'CSS', {
      configurable: true,
      value: { supports: () => true, escape: (value: string) => value }
    });
    anchorPositioning.value = false;
    // A flight never finishes here, so a picture that flew stays in the box.
    const animations = Object.getOwnPropertyDescriptor(Element.prototype, 'getAnimations');
    Object.defineProperty(Element.prototype, 'getAnimations', {
      configurable: true,
      value: () => [{ finished: new Promise(() => {}) }]
    });
    document.body.innerHTML =
      '<div data-player-media><div><div data-media-dock></div></div></div><div data-media-cell></div>';
    try {
      setMedium('watch');
      currentEpisode.value = episode('no-anchor', 'mp4');
      expect(video.parentElement).toBe(document.querySelector('[data-media-dock]'));
      video.getBoundingClientRect = () => new DOMRect(0, 0, 160, 90);
      miniClosed.value = true;
      expect(video.parentElement).toBe(document.querySelector('[data-media-cell]'));
    } finally {
      miniClosed.value = false;
      anchorPositioning.value = true;
      document.body.replaceChildren();
      if (animations) {
        Object.defineProperty(Element.prototype, 'getAnimations', animations);
      } else {
        delete (Element.prototype as { getAnimations?: unknown }).getAnimations;
      }
      if (css) {
        Object.defineProperty(globalThis, 'CSS', css);
      } else {
        delete (globalThis as { CSS?: unknown }).CSS;
      }
    }
  });
});
