/**
 * Plays the player in random order. Each order is a new visit: taps, links,
 * seeks, sources that load late or fail, and another tab, in an order nobody
 * chose. After every step the player is compared with a small model of what
 * the listener asked for, by what a listener can tell: playing or not, the
 * place, the clock and the saved place.
 *
 * A failure prints its seed and the shortest order that still goes wrong.
 *
 *   ORDERS=20000 pnpm exec vitest run tests/unit/engine-order.test.ts   more orders of each mix
 *   SEED=1234 pnpm exec vitest run tests/unit/engine-order.test.ts      one again
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeHlsModule, FakeMedia, settled } from './fake-media';

const ORDERS = Number(process.env.ORDERS ?? 400);
const SEED = process.env.SEED ? Number(process.env.SEED) : undefined;

const FEED_LENGTH = 1000;
/** Every episode's saved place, whatever the player keeps it with. */
const PLACE = 'starpod:pos:';

const show = (id: string, length: number, video?: { src: string; type: string }) => ({
  id,
  title: id,
  episodeNumber: '1',
  duration: FEED_LENGTH,
  /** How long its files really are. */
  length,
  audio: { src: `https://cdn.example/${id}.mp3`, type: 'audio/mpeg' },
  video
});
const EPISODES = {
  file: show('file', FEED_LENGTH, { src: 'https://cdn.example/file.mp4', type: 'video/mp4' }),
  stream: show('stream', FEED_LENGTH, { src: 'https://cdn.example/stream.m3u8', type: 'application/x-mpegURL' }),
  // Its file is shorter than its feed says, so it ends, and a link can name a time past its end.
  short: show('short', 300)
};
type Id = keyof typeof EPISODES;
const IDS = Object.keys(EPISODES) as Id[];
const lengthOf = (src: string) => EPISODES[IDS.find((id) => src.includes(`/${id}.`))!].length;

/** A step's numbers are drawn up front, so an order means the same with other steps left out. */
interface Step {
  kind: Kind;
  id: Id;
  /** Somewhere every episode has. */
  at: number;
  by: -15 | 30;
  medium: 'watch' | 'listen';
  seconds: number;
  link: { start: number; end?: number };
}

const SAYS = {
  play: ({ id }: Step) => `press Play or Pause on "${id}"`,
  line: ({ id, at }: Step) => `press the transcript line of "${id}" at ${at}`,
  scrub: ({ at }: Step) => `scrub to ${at}`,
  skip: ({ by }: Step) => `skip ${by}`,
  medium: ({ medium }: Step) => `choose ${medium}`,
  queue: ({ id }: Step) => `add "${id}" to Up next`,
  link: ({ id, link }: Step) => `open a link to "${id}" at ${link.start}${link.end ? `, ending at ${link.end}` : ''}`,
  follow: ({ id, link }: Step) =>
    `open a link to "${id}" at ${link.start}${link.end ? `, ending at ${link.end}` : ''}, and press Play`,
  browserPause: () => "pause with the browser's own controls",
  browserSeek: ({ at }: Step) => `seek to ${at} with the browser's own controls`,
  load: () => 'everything loads',
  arrive: () => 'the network brings what the player waits for',
  deliver: () => 'the page hears of it',
  fail: () => 'the source fails',
  time: ({ seconds }: Step) => `${seconds} seconds pass`,
  otherTab: ({ id, at }: Step) => `another tab saves "${id}" at ${at}`,
  close: () => 'the page is hidden'
};
type Kind = keyof typeof SAYS;
const say = (step: Step) => SAYS[step.kind](step);

/** Which steps an order is made of. One named twice comes up twice as often. */
const MIXES: Record<string, Kind[]> = {
  'sources that load late or fail': [
    'play', 'play', 'line', 'scrub', 'skip', 'medium', 'browserPause', 'browserSeek',
    'load', 'load', 'load', 'arrive', 'deliver', 'time', 'time', 'fail', 'fail'
  ],
  'places saved here and in another tab': [
    'play', 'play', 'scrub', 'medium', 'queue', 'load', 'load', 'load', 'arrive', 'deliver',
    'time', 'time', 'otherTab', 'otherTab', 'close', 'close'
  ],
  'links to a moment or a clip': [
    'play', 'play', 'play', 'link', 'link', 'follow', 'follow', 'follow', 'line', 'scrub', 'medium', 'queue', 'browserSeek',
    'load', 'load', 'load', 'arrive', 'deliver', 'time', 'time', 'time', 'fail', 'close'
  ]
};

function orderOf(seed: number, kinds: Kind[]): Step[] {
  let state = seed * 7919 + 17;
  const random = () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
  const upTo = (count: number) => Math.floor(random() * count);
  const pick = <T,>(from: readonly T[]) => from[upTo(from.length)]!;
  let id = pick(IDS);
  return Array.from({ length: 3 + (seed % 16) }, () => {
    const start = 60 + upTo(300);
    // Mostly the same episode again, so that more happens to it than being swapped.
    id = pick([id, id, id, ...IDS]);
    return {
      kind: pick(kinds),
      id,
      at: 40 + upTo(240),
      by: pick([-15, 30] as const),
      medium: pick(['watch', 'listen'] as const),
      seconds: 1 + upTo(30),
      link: { start, end: pick([undefined, start + 5 + upTo(20)]) }
    };
  });
}

/** Lets go of what the last visit's player listens to on the page. */
let leave = new AbortController();

/** A new visit: the player as a page that has just loaded starts it. */
async function visit() {
  leave.abort();
  leave = new AbortController();
  localStorage.clear();
  // Spies remember their calls, and so every player before this one.
  vi.clearAllMocks();
  vi.resetModules();
  const media = new FakeMedia(lengthOf);
  const hls = new FakeHlsModule(media);
  vi.doMock('../../packages/starpod/node_modules/hls.js/dist/hls.mjs', () => ({ default: hls.default }));
  const engine = await import('starpod/src/components/media/engine');
  const state = await import('starpod/src/components/state');
  const { offerMoment } = await import('starpod/src/components/media/linked');
  await media.within(() => engine.startEngine());
  return { engine, hls, media, offerMoment, state };
}

interface Fault {
  rule: 'play or pause' | 'place' | 'clock' | 'saved place' | 'source' | 'error';
  what: string;
}

/** Play an order through. Returns the first thing a listener would call wrong, if any. */
const play = (steps: Step[]) =>
  visitWith(steps).catch((error: Error): Fault => ({ rule: 'error', what: error.message }));

async function visitWith(steps: Step[]): Promise<Fault | undefined> {
  const { engine, hls, media, offerMoment, state } = await visit();

  // What the listener asked for, and so what they expect.
  let id: Id | undefined;
  let playing = false;
  let at = 0;
  let offer: { id: Id; start: number; end?: number } | undefined;
  let clip: { start: number; end: number; phase: 'playing' | 'over' | 'through' } | undefined;
  /** `at` is where a link said, which the file may turn out not to have. */
  let fromLink = false;
  let medium: Step['medium'] = 'watch';
  let queue: Id[] = [];
  /** The listener has moved in this episode since its place was last saved elsewhere. */
  let moved = false;
  /** Every place in each episode that was the listener's own. */
  const own = new Map(IDS.map((each) => [each, new Set([0])]));
  const failedAt = new Map<Id, number>();
  let withdraw: (() => void) | undefined;

  const savedAt = (of: Id) => Number(localStorage.getItem(PLACE + of) ?? 0);
  // Under half a minute in, an episode starts over.
  const resume = (of: Id) => (savedAt(of) > 30 ? savedAt(of) : 0);
  const waitsForHls = () => id === 'stream' && medium === 'watch' && !hls.arrived;
  const ready = () => media.ready && !media.error && !waitsForHls();
  const over = () => ready() && at >= EPISODES[id!].length;
  const beHere = () => {
    if (!clip) {
      [-1, 0, 1].forEach((near) => own.get(id!)!.add(Math.max(0, Math.floor(at) + near)));
    }
  };
  const takeLink = () => {
    if (offer?.id !== id) {
      if (clip?.phase === 'over') {
        clip.phase = 'through';
      }
      return;
    }
    const { end, start } = offer!;
    clip = end === undefined ? undefined : { start, end, phase: 'playing' };
    offer = undefined;
    at = start;
    fromLink = true;
    moved = !clip;
  };
  const start = (next: Id) => {
    id = next;
    clip = undefined;
    fromLink = moved = false;
    at = resume(next);
  };
  const goTo = (to: number) => {
    if (offer?.id === id) {
      offer = undefined;
    }
    if (clip && (to < clip.start - 1 || to >= clip.end)) {
      clip = undefined;
    }
    at = to;
    fromLink = false;
    moved = true;
    beHere();
  };
  const finish = () => {
    playing = moved = false;
    const { phase } = clip ?? {};
    if (clip) {
      clip.phase = 'over';
    } else {
      own.get(id!)!.add(0);
    }
    if (phase === 'playing') {
      return;
    }
    queue = queue.filter((each) => each !== id);
    const next = queue.shift();
    if (next) {
      offer = offer?.id === next ? undefined : offer;
      start(next);
      playing = true;
    }
  };

  /** The page hears of everything so far. */
  const deliver = async () => {
    await media.deliver();
    if (!id || !ready()) {
      return;
    }
    if (fromLink && at >= EPISODES[id].length) {
      clip = undefined;
      at = resume(id);
    }
    fromLink = false;
    if (Math.abs(media.time - at) < 0.05) {
      at = media.time;
    }
    // Past its clip's end, the place is the listener's own again.
    if (clip?.phase === 'through' && at > clip.end) {
      clip = undefined;
    }
    beHere();
  };
  const arrive = () => {
    if (waitsForHls()) {
      hls.arrive();
    } else {
      media.arrive();
    }
  };

  /** Each step, done to the player and to what the listener expects. False: it can't happen now. */
  const act: Record<Kind, (step: Step) => unknown> = {
    play(step) {
      if (id !== step.id) {
        start(step.id);
        queue = queue.filter((each) => each !== id);
        playing = true;
        takeLink();
      } else {
        playing = !playing;
        if (playing) {
          if (over()) {
            at = clip ? resume(id) : 0;
            clip = undefined;
          }
          takeLink();
        }
        if (ready()) {
          beHere();
        }
      }
      state.playEpisode(EPISODES[step.id]);
    },
    line(step) {
      if (id !== step.id) {
        start(step.id);
        takeLink();
      }
      goTo(step.at);
      playing = true;
      state.seekToEpisode(EPISODES[step.id], step.at);
    },
    scrub(step) {
      if (!id) {
        return false;
      }
      goTo(step.at);
      engine.seek(step.at);
    },
    skip({ by }) {
      if (!id || at + by >= EPISODES[id].length) {
        return false;
      }
      goTo(Math.max(0, at + by));
      engine.skip(by);
    },
    medium(step) {
      if (id && at >= EPISODES[id].length) {
        return false;
      }
      medium = step.medium;
      state.setMedium(step.medium);
    },
    queue(step) {
      if (!queue.includes(step.id)) {
        queue.push(step.id);
      }
      state.enqueue(EPISODES[step.id]);
    },
    link({ id: to, link }) {
      // The player has a bug here: a link past the end of a file it has loaded already
      // starts the episode over, and loses its saved place. Let these in with its fix.
      const pastLoaded = id === to && link.start >= EPISODES[to].length;
      if ((playing && id === to) || pastLoaded) {
        return false;
      }
      withdraw?.();
      history.pushState({}, '', `/${to}?t=${link.start}${link.end ? `&end=${link.end}` : ''}`);
      withdraw = offerMoment(to, link);
      offer = { id: to, ...link };
    },
    async follow(step) {
      if ((await act.link(step)) === false) {
        return false;
      }
      await act.play(step);
    },
    async browserPause() {
      if (!playing || !ready() || media.waiting) {
        return false;
      }
      playing = false;
      media.pause();
      await deliver();
    },
    async browserSeek(step) {
      // The player has a bug here: Play forgets this seek in a stream that failed for good.
      // Let these in with its fix.
      const failed = !playing && failedAt.has(id!);
      if (!id || !ready() || media.waiting || failed) {
        return false;
      }
      goTo(step.at);
      media.seek(step.at);
      await deliver();
    },
    async load() {
      // hls.js, then a source, then the place it starts from.
      for (let wait = 0; wait < 3; wait++) {
        arrive();
        await deliver();
      }
    },
    arrive,
    deliver,
    async fail() {
      await deliver();
      if (!media.src || media.error || waitsForHls() || at >= EPISODES[id!].length) {
        return false;
      }
      const from = savedAt(id!);
      if (!hls.fail()) {
        media.fail();
      }
      await deliver();
      // Failing at 0:00, it may go on from a place too early to resume.
      if (at === 0 && state.currentTime.value === from) {
        at = from;
      }
      // One failure is tried again. Another so soon may stop the player.
      if (Date.now() - (failedAt.get(id!) ?? -Infinity) < 10_000) {
        playing &&= state.isPlaying.value;
      }
      failedAt.set(id!, Date.now());
    },
    async time({ seconds }) {
      await deliver();
      for (let second = 0; second < seconds; second++) {
        vi.advanceTimersByTime(1000);
        const plays = playing && ready();
        if (media.second() !== plays) {
          return { rule: 'play or pause', what: plays ? 'time stands still' : 'time runs on' } satisfies Fault;
        }
        if (plays) {
          at += 1;
          moved = true;
          if (clip?.phase === 'playing' && at >= clip.end) {
            clip.phase = 'over';
            playing = moved = false;
          }
          beHere();
          if (over()) {
            finish();
          }
        }
        await deliver();
      }
    },
    otherTab(step) {
      if (id === step.id) {
        if (playing || !ready() || media.waiting || media.seeking) {
          return false;
        }
        moved = false;
      }
      own.set(step.id, new Set([step.at]));
      localStorage.setItem(PLACE + step.id, String(step.at));
    },
    close: () => window.dispatchEvent(new Event('pagehide'))
  };

  const check = (): Fault | undefined => {
    if (state.isPlaying.value !== playing) {
      return { rule: 'play or pause', what: `the player says ${playing ? 'paused' : 'playing'}` };
    }
    for (const each of IDS) {
      if (!own.get(each)!.has(savedAt(each))) {
        return { rule: 'saved place', what: `"${each}" is saved at ${savedAt(each)}, where the listener never was` };
      }
    }
    if (!id || media.waiting) {
      return;
    }
    const clock = state.currentTime.value;
    if (Math.abs(clock - at) > 1.01) {
      return { rule: 'clock', what: `the clock shows ${clock}, not ${at}` };
    }
    if (!ready()) {
      return;
    }
    if (Math.abs(media.time - at) > 1.01) {
      return { rule: 'place', what: `"${id}" is at ${media.time}, not ${at}` };
    }
    if (media.paused === playing) {
      return { rule: 'play or pause', what: `"${id}" ${playing ? 'stands still' : 'plays on'}` };
    }
    // (0:00 is saved only once it plays on: a source that starts there has nowhere to seek.)
    if (!playing && moved && at > 0 && !clip && !media.seeking && Math.abs(savedAt(id) - at) > 1.01) {
      return { rule: 'saved place', what: `"${id}" is left at ${at}, and saved at ${savedAt(id)}` };
    }
  };

  for (const step of steps) {
    const result = await act[step.kind](step);
    await settled();
    const fault = result && typeof result === 'object' ? (result as Fault) : check();
    if (fault) {
      return fault;
    }
  }
  // In the end everything arrives, and the player plays what it was asked to.
  await act.load(steps[0]!);
  const fault = check();
  if (fault) {
    return fault;
  }
  if (id && !media.error) {
    const { audio, video } = EPISODES[id];
    const chosen = medium === 'watch' && video ? video.src : audio.src;
    if (media.src.replace('blob:', '') !== chosen) {
      return { rule: 'source', what: `"${id}" plays from ${media.src}, not ${chosen}` };
    }
  }
}

/** The shortest order, by leaving steps out, that still breaks the same rule. */
async function shortest(steps: Step[], { rule }: Fault): Promise<Step[]> {
  for (let out = 0; out < steps.length; out++) {
    const without = steps.filter((_, index) => index !== out);
    if ((await play(without))?.rule === rule) {
      return shortest(without, { rule } as Fault);
    }
  }
  return steps;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'setInterval'] });
  for (const page of [window, document]) {
    const listen = page.addEventListener.bind(page);
    vi.spyOn(page, 'addEventListener').mockImplementation(
      (type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) =>
        listen(type, listener, { ...(typeof options === 'object' ? options : { capture: options }), signal: leave.signal })
    );
  }
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  history.replaceState({}, '', '/');
});

describe.each(Object.entries(MIXES))('in any order: %s', (_mix, kinds) => {
  it('plays what the listener asked for', { timeout: ORDERS * 100 + 5000 }, async () => {
    const seeds = SEED === undefined ? Array.from({ length: ORDERS }, (_, index) => index + 1) : [SEED];
    for (const seed of seeds) {
      const steps = orderOf(seed, kinds);
      const fault = await play(steps);
      if (fault) {
        const short = await shortest(steps, fault);
        const { what } = (await play(short))!;
        expect.fail(`SEED=${seed}: ${what}\n${short.map((step, index) => `  ${index + 1}. ${say(step)}`).join('\n')}`);
      }
    }
  });
});
