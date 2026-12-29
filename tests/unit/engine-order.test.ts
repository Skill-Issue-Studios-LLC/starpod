/**
 * Plays random orders of what a listener, the network and another tab can do,
 * and after each step compares the player with a model of what the listener
 * asked for: playing or not, the place, the clock, the clip a link named,
 * Up next and each episode's saved place. The model is visitWith()'s own
 * variables and the `act` table that moves them.
 *
 * If you changed what the player does on purpose, a failure here can mean the
 * model still expects the old way: change the model with the player. If you
 * did not, the printed order is a bug in the player.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FakeHlsModule, FakeMedia, settled } from './fake-media';

function wholeNumber(name: 'ORDERS' | 'SEED', least: number) {
  const given = process.env[name];
  if (!given) {
    return undefined;
  }
  const number = Number(given);
  if (!Number.isSafeInteger(number) || number < least) {
    throw new Error(`${name} must be a whole number, ${least} or more, not "${given}"`);
  }
  return number;
}
const ORDERS = wholeNumber('ORDERS', 1) ?? 400;
const SEED = wholeNumber('SEED', 0);

const FEED_LENGTH = 1000;
const RESUMES_AFTER_SECONDS = 30;
const RETRY_WINDOW_MS = 10_000;
const FAILURES_BEFORE_IT_MUST_STOP = 6;
const PLACE = 'starpod:pos:';

const show = (id: string, length: number, video?: { src: string; type: string }) => ({
  id,
  title: id,
  episodeNumber: '1',
  duration: FEED_LENGTH,
  length,
  audio: { src: `https://cdn.example/${id}.mp3`, type: 'audio/mpeg' },
  video
});
const EPISODES = {
  file: show('file', FEED_LENGTH, { src: 'https://cdn.example/file.mp4', type: 'video/mp4' }),
  stream: show('stream', FEED_LENGTH, { src: 'https://cdn.example/stream.m3u8', type: 'application/x-mpegURL' }),
  short: show('short', 300)
};
type Id = keyof typeof EPISODES;
const IDS = Object.keys(EPISODES) as Id[];
const lengthOf = (src: string) => EPISODES[IDS.find((id) => src.includes(`/${id}.`))!].length;

interface Step {
  kind: Kind;
  id: Id;
  at: number;
  by: -15 | 30;
  medium: 'watch' | 'listen';
  seconds: number;
  link: { start: number; end?: number };
}

const stutterSeconds = ({ seconds }: Step) => 1 + (seconds % 8);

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
  stutter: (step: Step) => `the source fails, loads again, and fails again after ${stutterSeconds(step)} seconds`,
  outage: () => 'the network goes, and every source fails',
  time: ({ seconds }: Step) => `${seconds} seconds pass`,
  otherTab: ({ id, at }: Step) => `another tab saves "${id}" at ${at}`,
  close: () => 'the page is hidden'
};
type Kind = keyof typeof SAYS;
const say = (step: Step) => SAYS[step.kind](step);

const MIXES: Record<string, Kind[]> = {
  'sources that load late or fail': [
    'play', 'play', 'line', 'scrub', 'skip', 'medium', 'browserPause', 'browserSeek',
    'load', 'load', 'load', 'arrive', 'deliver', 'time', 'time', 'fail', 'fail', 'stutter', 'outage'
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
    id = pick([id, id, id, ...IDS]);
    return {
      kind: pick(kinds),
      id,
      at: 40 + upTo(240),
      by: pick([-15, 30] as const),
      medium: pick(['watch', 'listen'] as const),
      seconds: 1 + upTo(pick([8, 30])),
      link: { start, end: pick([undefined, start + 5 + upTo(20)]) }
    };
  });
}

let leave = new AbortController();

async function visit() {
  leave.abort();
  leave = new AbortController();
  localStorage.clear();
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

const play = (steps: Step[]) =>
  visitWith(steps).catch((error: Error): Fault => ({ rule: 'error', what: error.message }));

async function visitWith(steps: Step[]): Promise<Fault | undefined> {
  const { engine, hls, media, offerMoment, state } = await visit();

  let id: Id | undefined;
  let playing = false;
  let at = 0;
  let offer: { id: Id; start: number; end?: number } | undefined;
  let clip: { start: number; end: number; phase: 'playing' | 'over' | 'through' } | undefined;
  let fromLink = false;
  let ownPlaceBeforeLink = 0;
  let medium: Step['medium'] = 'watch';
  let queue: Id[] = [];
  let moved = false;
  const own = new Map(IDS.map((each) => [each, [0]]));
  const failedAt = new Map<Id, number>();
  let withdraw: (() => void) | undefined;

  const savedAt = (of: Id) => Number(localStorage.getItem(PLACE + of) ?? 0);
  const ownPlace = (of: Id) => (own.get(of)!.includes(savedAt(of)) ? savedAt(of) : own.get(of)!.at(-1)!);
  const resume = (of: Id) => (ownPlace(of) > RESUMES_AFTER_SECONDS ? ownPlace(of) : 0);
  const waitsForHls = () => id === 'stream' && medium === 'watch' && !hls.arrived;
  const ready = () => media.ready && !media.error && !waitsForHls();
  const over = () => ready() && at >= EPISODES[id!].length;
  const beHere = () => {
    if (!clip) {
      own.get(id!)!.push(...[-1, 1, 0].map((near) => Math.max(0, Math.floor(at) + near)));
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
    ownPlaceBeforeLink = resume(id!);
    if (clip) {
      own.set(id!, [ownPlace(id!)]);
    }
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
      own.get(id!)!.push(0);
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

  const deliver = async () => {
    await media.deliver();
    if (!id || !ready()) {
      return;
    }
    if (fromLink && at >= EPISODES[id].length) {
      clip = undefined;
      at = ownPlaceBeforeLink;
    }
    fromLink = false;
    if (Math.abs(media.time - at) < 0.05) {
      at = media.time;
    }
    if (clip?.phase === 'through' && at > clip.end) {
      clip = undefined;
    }
    beHere();
  };
  let askedForHls = false;
  const arrive = () => {
    if (askedForHls && !hls.arrived) {
      hls.arrive();
    } else {
      media.arrive();
    }
  };

  const fail = async () => {
    await deliver();
    if (!media.src || media.error || waitsForHls() || at >= EPISODES[id!].length) {
      return false;
    }
    const knownBugFailingAtZeroGoesBackToTheSavedPlace = ready() && at === 0 && savedAt(id!) > 0;
    if (knownBugFailingAtZeroGoesBackToTheSavedPlace) {
      return false;
    }
    const neverLoaded = !ready();
    if (!hls.fail()) {
      media.fail();
    }
    await deliver();
    const sinceLastFailure = Date.now() - (failedAt.get(id!) ?? -Infinity);
    const mayGiveUp = sinceLastFailure < RETRY_WINDOW_MS || (neverLoaded && failedAt.has(id!));
    if (mayGiveUp && !state.isPlaying.value) {
      playing = false;
    }
    failedAt.set(id!, Date.now());
  };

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
      const knownBugLinkPastTheEndOfALoadedFile =
        id === to && ready() && link.start >= EPISODES[to].length;
      if (knownBugLinkPastTheEndOfALoadedFile) {
        return false;
      }
      withdraw?.();
      history.pushState({}, '', `/${to}?t=${link.start}${link.end ? `&end=${link.end}` : ''}`);
      withdraw = offerMoment(to, link);
      offer = { id: to, ...link };
      // As StageControls does, on the page of the episode that is playing.
      if (playing && id === to) {
        engine.followLink(to);
        takeLink();
        if (ready()) {
          beHere();
        }
      }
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
      const knownBugPlayForgetsASeekAfterGivingUp = !playing && failedAt.has(id!);
      if (!id || !ready() || media.waiting || knownBugPlayForgetsASeekAfterGivingUp) {
        return false;
      }
      goTo(step.at);
      media.seek(step.at);
      await deliver();
    },
    async load() {
      for (let wait = 0; wait < 3; wait++) {
        arrive();
        await deliver();
      }
    },
    arrive,
    deliver,
    fail,
    async stutter(step) {
      if ((await fail()) === false) {
        return false;
      }
      await act.load(step);
      return (await act.time({ ...step, seconds: stutterSeconds(step) })) ?? fail();
    },
    async outage() {
      for (let failures = 0; failures < FAILURES_BEFORE_IT_MUST_STOP; failures++) {
        if ((await fail()) === false) {
          return failures > 0;
        }
      }
      return playing ? ({ rule: 'play or pause', what: 'it never gives up' } satisfies Fault) : undefined;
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
      own.set(step.id, [step.at]);
      localStorage.setItem(PLACE + step.id, String(step.at));
    },
    close: () => window.dispatchEvent(new Event('pagehide'))
  };

  const check = (): Fault | undefined => {
    if (state.isPlaying.value !== playing) {
      return { rule: 'play or pause', what: `the player says ${playing ? 'paused' : 'playing'}` };
    }
    for (const each of IDS) {
      const places = own.get(each)!;
      const saved = places.lastIndexOf(savedAt(each));
      if (saved < 0) {
        const what =
          clip && each === id
            ? `a clip moves the saved place of "${each}" from ${places.at(-1)} to ${savedAt(each)}`
            : `"${each}" is saved at ${savedAt(each)}, not where the listener was last`;
        return { rule: 'saved place', what };
      }
      places.splice(0, saved);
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
    const stoppedAtOwnPlace = !playing && moved && !clip && !media.seeking;
    const savedOnlyOncePlayed = at === 0;
    if (stoppedAtOwnPlace && !savedOnlyOncePlayed && Math.abs(savedAt(id) - at) > 1.01) {
      return { rule: 'saved place', what: `"${id}" is left at ${at}, and saved at ${savedAt(id)}` };
    }
  };

  for (const step of steps) {
    const result = await act[step.kind](step);
    await settled();
    askedForHls ||= waitsForHls();
    const fault = result && typeof result === 'object' ? (result as Fault) : check();
    if (fault) {
      return fault;
    }
  }
  await act.load(steps[0]!);
  const fault = check();
  if (fault) {
    return fault;
  }
  if (id && !media.error) {
    const { audio, video } = EPISODES[id];
    const chosen = medium === 'watch' && video ? video.src : audio.src;
    const mayPlay = failedAt.has(id) ? [chosen, audio.src] : [chosen];
    if (!mayPlay.includes(media.src.replace('blob:', ''))) {
      return { rule: 'source', what: `"${id}" plays from ${media.src}, not ${chosen}` };
    }
  }
}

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

describe.each(Object.entries(MIXES))('in any order: %s', (mix, kinds) => {
  it('plays what the listener asked for', { timeout: ORDERS * 100 + 5000 }, async () => {
    const seeds = SEED === undefined ? Array.from({ length: ORDERS }, (_, index) => index + 1) : [SEED];
    for (const seed of seeds) {
      const steps = orderOf(seed, kinds);
      const fault = await play(steps);
      if (fault) {
        const short = await shortest(steps, fault);
        const { what } = (await play(short))!;
        const order = short.map((step, index) => `  ${index + 1}. ${say(step)}`).join('\n');
        expect.fail(`${what}\n${order}\nAgain: SEED=${seed} pnpm exec vitest run tests/unit/engine-order.test.ts -t '${mix}'`);
      }
    }
  });
});
