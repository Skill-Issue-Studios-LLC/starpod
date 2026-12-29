/**
 * The media engine: one <video> element for the whole visit.
 *
 * It plays the episode's HLS video when the visitor is watching and the MP3
 * enclosure when they are listening (a <video> element plays audio just as
 * well, and keeps one element to persist).
 *
 * The element has two homes in the page flow, an episode page's stage slot
 * (`[data-media-slot]`) and the player's cell (`[data-media-cell]`, docked in
 * the bar or large in the expanded player), and one in the air: the floating
 * box (`[data-player-media]`), which sits in a corner as picture-in-picture
 * and carries every journey between places. The box is anchored to wherever
 * it is going and flies there with PropFLIP from the pixels the picture was
 * on, so a journey can turn around mid-flight. Moving a media element in the
 * DOM does not interrupt playback, and the View Transitions API morphs it on
 * navigation because it carries a stable `view-transition-name`.
 *
 * Client-only. Import it from islands, never from server code.
 */
import { batch, effect, signal } from '@preact/signals';
import type Hls from 'hls.js';

import { flipFrom, registerFlipTargets } from '../../motion/propflip';
import {
  activeMedium,
  anchorPositioning,
  currentEpisode,
  currentTime,
  failure,
  isBuffering,
  isMuted,
  isPlaying,
  mediaDuration,
  mediaHost,
  miniClosed,
  phoneScreen,
  pictureDocked,
  pipCorner,
  playbackRate,
  playerExpanded,
  playNext,
  preferredMedium,
  rememberRate,
  savedPlace,
  seekTo,
  type Medium,
  type PlayableEpisode
} from '../state';
import { chapters } from './chapters';
import { clip, clipEnds, inClip, leaveMoment, offered, takeMoment } from './linked';
import { markHeard, readPosition, resumePoint, savePosition } from './position';
import { startPip } from './pip';
import { publish, READING } from './publish';
import { installShortcuts } from './shortcuts';
import { startStageLight } from './stage-light';

let element: HTMLVideoElement | null = null;
/** The playhead last saved, for the episode that owns it. */
let lastSaved = 0;

/**
 * True while the current episode's stage is scrolled mostly out of view. A
 * playing episode then leaves the stage for its picture-in-picture place and
 * comes back when the visitor scrolls up again.
 */
export const stageOutOfView = signal(false);

/**
 * Where the picture is, or is flying to: its stage, a corner of the screen
 * (picture-in-picture), or the player's cell.
 */
export type Station = 'stage' | 'corner' | 'cell';
export const mediaStation = signal<Station>('corner');
let started = false;

/**
 * One source, from the request for it until the next one's. A callback holds
 * the Load it was made for, and does nothing once `load` is another.
 */
interface Load {
  readonly id: string;
  readonly medium: Medium;
  ready: boolean;
  /** It is to be loaded again: at once, or once out of retries, on Play. */
  failed: boolean;
  /**
   * Where the player last sent the playhead: a source still loading starts
   * there, and a failed one loads again from there.
   */
  at: number;
  linkedStart: number | undefined;
  replaces: boolean;
  hls: Hls | null;
  /** Handed on from source to source: a failure soon after it is final. */
  lastRetry: { id: string; when: number } | undefined;
}
let load: Load | null = null;

const loading = () => !load?.ready || load.id !== currentEpisode.peek()?.id;
/**
 * Between one source and the next. Plays asked for meanwhile are left to
 * begin() (in loadSource), and a play the swap cuts short, or a pause it
 * causes, says nothing about what the visitor wants.
 */
const swapping = () => Boolean(load?.replaces && !load.ready);
const startAt = () => load?.at ?? 0;

/** A failed source is reloaded once; another failure this soon stays stopped. */
const RETRY_WINDOW_MS = 10_000;
/**
 * Episodes whose video host refused a CORS request: their video plays
 * without one (the stage light can't sample it, which costs only its tone).
 */
const withoutCors = new Set<string>();

/**
 * The source failed (the element's error, or a fatal hls.js error): reload
 * it once where it stopped, playing again if it was playing. A second
 * failure, inside the retry window or before anything was ready, gives up on
 * it (giveUp) rather than looping, so nothing waits on a spinner. The same
 * failure reported twice (hls.js and the element both) is handled once: the
 * reload moves on to a new source, and a report for the old one is dropped.
 */
function recover(source = load) {
  const video = element;
  const episode = currentEpisode.value;
  isBuffering.value = false;
  if (!video || !episode || !source || source !== load) {
    return;
  }
  // One that never got ready goes on from where it was to start.
  source.at = video.currentTime || (loading() ? source.at : readPosition(episode.id));
  source.failed = true;
  const now = Date.now();
  const again = source.lastRetry?.id === episode.id;
  if (again && (loading() || now - source.lastRetry!.when < RETRY_WINDOW_MS)) {
    // The next Play loads it again (a failed element refuses play() until a
    // new load).
    source.replaces = false;
    source.lastRetry = { id: episode.id, when: now };
    giveUp(episode.id);
    return;
  }
  // A video asked for with CORS from a host that sends no CORS headers fails
  // as unsupported. Before spending the retry, ask again without CORS.
  if (!source.hls && video.crossOrigin && video.error?.code === 4 && !withoutCors.has(episode.id)) {
    withoutCors.add(episode.id);
  } else {
    source.lastRetry = { id: episode.id, when: now };
  }
  void loadSource(episode, activeMedium.value);
}

/**
 * A source that won't load: a video gives way to the episode's audio, which
 * the effect on the medium loads, and audio has nothing after it. The
 * visitor's stored choice stands, for the next episode or another try.
 */
function giveUp(id: string) {
  batch(() => {
    if (activeMedium.peek() === 'watch') {
      failure.value = { id, of: 'video' };
      preferredMedium.value = 'listen';
    } else {
      endStandIn();
      failure.value = { id, of: 'episode' };
      isPlaying.value = false;
    }
  });
}

/** Audio no longer stands in for a video that failed. */
function endStandIn() {
  if (failure.peek()?.of === 'video') {
    preferredMedium.value = 'watch';
  }
}

/** The last place saved, playing or not. */
let lastPlace: { id: string; seconds: number } | null = null;

function keepPlace(id: string, seconds: number) {
  const place = savePosition(id, seconds);
  if (place === undefined) {
    return;
  }
  lastPlace = { id, seconds: place };
  if (!isPlaying.peek()) {
    savedPlace.value = lastPlace;
  }
}

/** play() returns a promise in modern browsers and nothing in older ones. */
function safePlay(media: HTMLMediaElement) {
  const refused = (error?: unknown) => {
    // A source that failed refuses play() too, in WebKit and Firefox before its
    // error event: that is recover()'s to answer.
    if (!swapping() && !media.error && (error as Error | undefined)?.name !== 'AbortError') {
      isPlaying.value = false;
    }
  };
  try {
    const attempt = media.play() as Promise<void> | undefined;
    attempt?.catch?.(refused);
  } catch (error) {
    refused(error);
  }
}

function createElement(): HTMLVideoElement {
  const video = document.createElement('video');
  video.className = 'starpod-media';
  video.playsInline = true;
  video.preload = 'metadata';
  video.setAttribute('playsinline', '');
  video.setAttribute('aria-label', 'Episode video');
  video.defaultPlaybackRate = video.playbackRate = playbackRate.peek();
  // Playback as --live-* custom properties, for CSS to follow (publish.ts).
  // Between sources the element reads 0: the clock says where the next starts.
  publish(video, () =>
    loading()
      ? { currentTime: startAt(), duration: mediaDuration.peek() || currentEpisode.peek()?.duration || 0 }
      : video
  );
  const showTime = () => {
    if (!loading()) {
      currentTime.value = video.currentTime;
    }
  };

  video.addEventListener('timeupdate', () => {
    showTime();
    if (!loading() && clipEnds(currentEpisode.peek()?.id, video.currentTime)) {
      isPlaying.value = false;
    }
    if (Math.abs(video.currentTime - lastSaved) > 5) {
      saveProgress();
    }
    updatePositionState();
  });
  // Playing, the place is saved every few seconds; stopping anywhere, at once.
  video.addEventListener('seeked', saveProgress);
  // Only a place moved to here: another tab may have saved a newer one. Paused,
  // WebKit's clock can still settle a little after its event.
  window.addEventListener('pagehide', () => {
    if (Math.abs(video.currentTime - lastSaved) > (video.paused ? 1 : 0)) {
      saveProgress();
    }
  });
  // A seek (skip, scrubber, transcript line) can take a moment to land on a
  // far-off HLS segment, and browsers hold timeupdate until it does. Publish
  // the destination at once so the live transcript and the scrubber follow
  // the visitor, not the network.
  video.addEventListener('seeking', () => {
    showTime();
    // Anywhere the player did not send it, the visitor did, with the
    // browser's own controls.
    if (!loading() && Math.abs(video.currentTime - startAt()) > 1) {
      leaveMoment(currentEpisode.peek()?.id, video.currentTime);
    }
  });
  // Ready once it has a frame to show: until then an episode's stage keeps
  // its artwork (stage.css). loadSource() takes the mark away.
  video.addEventListener('loadeddata', () => (video.dataset.ready = ''));
  video.addEventListener('durationchange', () => {
    if (Number.isFinite(video.duration)) {
      mediaDuration.value = video.duration;
    } else if (!loading()) {
      mediaDuration.value = 0;
    }
  });
  // Both events are queued, so on a slow device one can arrive after the
  // opposite has been asked for: the element says which holds. (Taken at its
  // word, a Pause right after Play set the two undoing each other.)
  video.addEventListener('play', () => {
    if (!video.paused) {
      isPlaying.value = true;
    }
  });
  video.addEventListener('pause', () => {
    saveProgress();
    // A pause from a failed source is not the visitor's (recover() decides).
    if (video.paused && !swapping() && !video.error) {
      isPlaying.value = false;
    }
  });
  video.addEventListener('error', () => {
    // Aborted means a new source replaced this one: nothing failed.
    if (video.error && video.error.code !== 1 /* MEDIA_ERR_ABORTED */) {
      recover();
    }
  });
  video.addEventListener('waiting', () => (isBuffering.value = true));
  video.addEventListener('playing', () => {
    isBuffering.value = false;
    // At once: the place is next saved seconds from now, and a page left
    // before then may not save it (seen in Firefox).
    const id = currentEpisode.peek()?.id;
    if (id && !loading() && !inClip(id)) {
      markHeard(id);
    }
  });
  video.addEventListener('canplay', () => (isBuffering.value = false));
  video.addEventListener('ratechange', () => {
    playbackRate.value = video.playbackRate;
  });
  video.addEventListener('ended', () => {
    const id = currentEpisode.value?.id;
    isPlaying.value = false;
    const under = inClip(id);
    if (under) {
      // The file goes no further than its clip: the listener's own place is
      // still somewhere else.
      clip.value = { ...under, phase: 'over' };
      if (under.phase !== 'through') {
        return;
      }
    } else if (id) {
      keepPlace(id, 0);
    }
    batch(() => {
      // Nobody pressed Play on the link of the page that is open: Up next
      // starts its episode where the listener left it.
      if (playNext() && offered.peek()?.id === currentEpisode.peek()?.id) {
        offered.value = null;
      }
    });
  });

  return video;
}

/**
 * Save the playhead as the current episode's resume point. Only the episode
 * whose source is ready owns the playhead: a source being reset reads 0,
 * which is no one's progress. Nor is a clip someone sent.
 */
function saveProgress() {
  const id = currentEpisode.value?.id;
  if (element && id && !loading() && !inClip(id)) {
    lastSaved = element.currentTime;
    keepPlace(id, element.currentTime);
  }
}

function updatePositionState() {
  if (!element || !('mediaSession' in navigator)) {
    return;
  }
  const duration = element.duration;
  if (!Number.isFinite(duration) || duration <= 0) {
    return;
  }
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: element.playbackRate,
      position: Math.min(element.currentTime, duration)
    });
  } catch {
    // Some browsers reject position state mid-load; the next tick retries.
  }
}

function canPlayHlsNatively(video: HTMLVideoElement) {
  return Boolean(video.canPlayType('application/vnd.apple.mpegurl'));
}

async function loadSource(episode: PlayableEpisode, medium: Medium) {
  const video = element!;
  const previous = load;
  const last = previous?.id === episode.id ? previous : null;
  const sameEpisode = last !== null && !last.failed;
  // Switching medium mid-episode keeps the visitor's place (still pending in
  // `at` if the source isn't ready yet); a new episode starts at the moment
  // their link named, or resumes where they left it last time; a failed
  // source, where it stopped, unless a link was followed since.
  const takesLink = !last || (last.failed && isPlaying.peek());
  const moment = takesLink ? takeMoment(episode.id) : undefined;
  const left = sameEpisode && last.ready ? video.currentTime : last?.at;
  const source: Load = {
    id: episode.id,
    medium,
    ready: false,
    failed: false,
    at: moment ?? left ?? resumePoint(episode.id),
    linkedStart: moment ?? last?.linkedStart,
    replaces: swapping(),
    hls: null,
    // Another episode: a failure earlier in the visit doesn't count.
    lastRetry: last?.lastRetry
  };
  load = source;

  previous?.hls?.destroy();
  if (!sameEpisode) {
    mediaDuration.value = 0;
  }
  waitAt(source.at);
  delete video.dataset.ready;
  // Asked only now: Firefox empties currentSrc when hls.js lets go.
  if (video.currentSrc) {
    // The old source's pause on the way out is not the visitor's. Paused
    // now, it can't play on past `at` while hls.js loads.
    source.replaces = true;
    video.pause();
  }
  if (!sameEpisode && video.currentSrc) {
    // Let go of the last episode before anything waits (hls.js is imported
    // on first use): left attached, a play asked for meanwhile would replay
    // it from the start, and a seek would land in it.
    video.removeAttribute('src');
    video.load();
  }
  video.poster = episode.image ?? '';
  video.dataset.medium = medium;

  if (medium === 'watch' && episode.video) {
    // Video frames are sampled for the stage's light (publish.ts), which
    // needs a CORS-clean picture, unless the host has refused CORS (recover).
    if (withoutCors.has(episode.id)) {
      video.removeAttribute('crossorigin');
    } else {
      video.crossOrigin = 'anonymous';
    }
    const isHls = /mpegurl/i.test(episode.video.type);
    if (!isHls || canPlayHlsNatively(video)) {
      video.src = episode.video.src;
    } else {
      const HlsClass = await import('hls.js').then(
        (module) => module.default,
        () => null
      );
      // Another source may have been chosen while it loaded.
      if (source !== load) {
        return;
      }
      if (HlsClass?.isSupported()) {
        const hls = (source.hls = new HlsClass({ startPosition: source.at, capLevelToPlayerSize: true }));
        hls.on(HlsClass.Events.ERROR, (_event, data) => data.fatal && recover(source));
        hls.loadSource(episode.video.src);
        hls.attachMedia(video);
      } else {
        // No MSE, or hls.js failed to load: audio rather than a black frame.
        giveUp(episode.id);
        return;
      }
    }
  } else {
    // Audio as the feed serves it: an enclosure needn't send CORS headers.
    video.removeAttribute('crossorigin');
    video.src = episode.audio.src;
  }

  const begin = () => {
    if (source !== load) {
      return;
    }
    // A link can name a time the feed's length has and the file does not.
    if (source.at === source.linkedStart && source.at >= video.duration) {
      clip.value = null;
      waitAt(resumePoint(episode.id));
    }
    if (Math.abs(video.currentTime - source.at) > 1) {
      video.currentTime = source.at;
    }
    source.ready = true;
    lastSaved = video.currentTime;
    // What the visitor wants now: a Pause while it loaded holds.
    if (isPlaying.value) {
      safePlay(video);
    }
  };
  if (video.readyState >= 1) {
    begin();
  } else {
    video.addEventListener('loadedmetadata', begin, { once: true });
  }

  setMediaSession(episode);
}

function setMediaSession(episode: PlayableEpisode) {
  if (!('mediaSession' in navigator)) {
    return;
  }
  navigator.mediaSession.metadata = new MediaMetadata({
    title: episode.title,
    artist: document.querySelector('meta[property="og:site_name"]')?.getAttribute('content') ?? '',
    artwork: episode.image
      ? [{ src: new URL(episode.image, location.href).href, sizes: '512x512' }]
      : [],
    // Not in TypeScript's DOM types yet; browsers without it ignore it.
    ...{
      chapterInfo: chapters.peek().map(({ start, title }) => ({ startTime: start, title }))
    }
  });
  const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
    ['play', () => (isPlaying.value = true)],
    ['pause', () => (isPlaying.value = false)],
    ['seekbackward', (d) => skip(-(d.seekOffset ?? 15))],
    ['seekforward', (d) => skip(d.seekOffset ?? 30)],
    // A scrub on the lock screen keeps play or pause as it is.
    ['seekto', (d) => d.seekTime !== undefined && seek(d.seekTime)]
  ];
  for (const [action, handler] of handlers) {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      // Unsupported action on this browser.
    }
  }
}

export function skip(seconds: number) {
  if (!element) {
    return;
  }
  // Until the source says how long it is, the length the player shows.
  const max = Number.isFinite(element.duration)
    ? element.duration
    : mediaDuration.peek() || currentEpisode.peek()?.duration || Infinity;
  seek(Math.max(0, Math.min(max, (loading() ? startAt() : element.currentTime) + seconds)));
}

/** The source still loading will start here, and the clock says so meanwhile. */
function waitAt(seconds: number) {
  if (load) {
    load.at = seconds;
  }
  currentTime.value = seconds;
  element?.dispatchEvent(new Event(READING));
}

/** The visitor seeks, without changing play/pause (the scrubber). */
export function seek(seconds: number) {
  if (!element) {
    return;
  }
  leaveMoment(currentEpisode.peek()?.id, seconds);
  if (!loading()) {
    element.currentTime = seconds;
  }
  waitAt(seconds);
}

/** Goes where a link to the current episode says to, if one is waiting. */
export function followLink(id: string): boolean {
  const moment = takeMoment(id);
  if (moment === undefined) {
    return false;
  }
  if (load) {
    load.linkedStart = moment;
  }
  seek(moment);
  return true;
}

/** Is the media element (or its container) showing fullscreen right now? */
function isFullscreen() {
  return Boolean(element) && document.fullscreenElement === element;
}

/**
 * Real fullscreen for the video, through the browser's own API. iPhone Safari
 * only offers `webkitEnterFullscreen` on the video element itself, so that is
 * the fallback. The element has no native controls while it lives on the
 * page; they come on for fullscreen so the visitor can pause or leave.
 */
export function enterFullscreen() {
  const video = element as
    | (HTMLVideoElement & { webkitEnterFullscreen?: () => void })
    | null;
  if (!video) {
    return;
  }
  if (typeof video.requestFullscreen === 'function') {
    video.controls = true;
    void video.requestFullscreen().catch(() => {
      video.controls = false;
    });
  } else if (typeof video.webkitEnterFullscreen === 'function') {
    video.webkitEnterFullscreen();
  }
}

export function setRate(rate: number) {
  if (element) {
    // The default too: loading a new source (Watch/Listen, the next episode,
    // a retry) resets the rate to it.
    element.defaultPlaybackRate = rate;
    element.playbackRate = rate;
    rememberRate(rate);
  }
}

/** Move the element into a container without interrupting playback. */
function moveInto(container: Element) {
  if (!element || element.parentElement === container) {
    return;
  }
  const target = container as Element & {
    moveBefore?: (node: Node, child: Node | null) => void;
  };
  if (typeof target.moveBefore === 'function' && element.isConnected) {
    target.moveBefore(element, null);
  } else {
    container.appendChild(element);
  }
  mediaHost.value = container.closest('[data-media-slot]') ? 'stage' : 'dock';
}

const box = () => document.querySelector<HTMLElement>('[data-player-media]');
const flyer = (outer: HTMLElement) => outer.firstElementChild as HTMLElement;

/** The in-page home for a station: the current episode's stage slot, or the player's cell. */
function homeOf(station: Station) {
  if (station === 'corner') {
    return null;
  }
  const id = currentEpisode.value?.id;
  const selector =
    station === 'cell'
      ? '[data-media-cell]'
      : id && `[data-media-slot][data-episode-id="${CSS.escape(id)}"]`;
  return selector ? document.querySelector<HTMLElement>(selector) : null;
}

/** Half or more of a stage's picture is on screen. */
function halfInView(frame: Element) {
  const rect = frame.getBoundingClientRect();
  const shown = Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0);
  return rect.height > 0 && shown / rect.height >= 0.5;
}

/** `fresh`: the episode has just changed, so its stage (if any) is not watched yet. */
function decideStation(fresh = false): Station {
  const slot = homeOf('stage');
  const hasCell = Boolean(homeOf('cell'));
  if (playerExpanded.value && hasCell) {
    return 'cell';
  }
  // A paused picture stays on its stage when the page scrolls past it; a
  // playing one leaves for its picture-in-picture place. A stage this play
  // has only just made current is watched once its island renders (watchStage):
  // until then, where it is on screen decides.
  const away = slot && fresh ? !halfInView(slot) : stageOutOfView.value;
  const resting = element?.parentElement === slot && !isPlaying.value;
  if (slot && (!away || resting)) {
    return 'stage';
  }
  return hasCell && (miniClosed.value || pictureDocked.value)
    ? 'cell'
    : 'corner';
}

let flight = 0;
// Where the picture was on the page being navigated away from.
let departure: DOMRect | null = null;
// The artwork of the episode row last played from, where a first picture starts.
let launch: DOMRect | null = null;
// The episode whose picture is on screen (the one last placed).
let shown: string | null = null;

/** The box waits, invisible, on the home the element lives in. */
function park(outer: HTMLElement, station: Station) {
  outer.dataset.station = station;
  outer.dataset.parked = '';
}

/**
 * Put the element where it belongs and fly it there. A journey from an in-page
 * home starts with the element stepping into the box, which is parked exactly
 * over it; a journey to one ends with the box landing on it and handing the
 * element over. `again` flies even when nothing changed (a drag let go over
 * the corner it came from, or fullscreen closing).
 */
export function placeMedia(mode?: 'again') {
  const outer = box();
  // Moving an element out of its parent ends fullscreen; stay put until the
  // visitor leaves it.
  if (!element || !outer || isFullscreen()) {
    return;
  }
  if (!currentEpisode.value) {
    park(outer, 'corner');
    return;
  }
  const holder = outer.querySelector('[data-media-dock]')!;
  const own = shown === currentEpisode.value.id;
  shown = currentEpisode.value.id;
  const station = decideStation(!own);
  const home = homeOf(station);
  mediaStation.value = station;
  // The stage's slot is the picture's anchor only once its stage is marked
  // current, which the stage's own island does after it hydrates. Mark it
  // here, before measuring: after a navigation this runs first.
  if (station === 'stage') {
    home?.closest('[data-stage]')?.setAttribute('data-current', '');
  }
  const unchanged =
    outer.dataset.station === station &&
    outer.dataset.corner === pipCorner.value &&
    element.parentElement === (outer.dataset.parked === undefined ? holder : home);
  if (unchanged && !mode) {
    return;
  }
  // First: the pixels the picture is on now (or was on, on the page just
  // left; or, the first time, the artwork of the row it was played from),
  // before anything moves. Another episode's picture is not where this one
  // comes from: a new episode starts from its row's artwork, or else from
  // nowhere (played from its own stage, say), and goes straight home.
  // (In its box it is the box that flies: the picture inside may be leaning.)
  const seen = element.parentElement === holder ? flyer(outer) : element;
  const from = departure ?? (own && element.isConnected ? seen.getBoundingClientRect() : launch);
  if (from && from === launch) {
    // Start the box at the artwork's size, so its size tweens from there.
    outer.style.width = `${from.width}px`;
    outer.style.height = `${from.height}px`;
    outer.getBoundingClientRect();
  }
  departure = launch = null;
  outer.style.width = outer.style.height = '';
  outer.dataset.corner = pipCorner.value;
  ++flight;

  if (home && element.parentElement === home) {
    park(outer, station);
    return;
  }
  // Flights need anchor positioning to target a home that scrolls. With
  // nowhere to fly from, the box would only grow on its new home from the
  // size it was parked at.
  if (home && (!anchorPositioning.value || !from?.width)) {
    moveInto(home);
    park(outer, station);
    return;
  }
  moveInto(holder);
  outer.dataset.station = station;
  delete outer.dataset.parked;
  if (from?.width) {
    flipFrom(flyer(outer), from);
  }
  if (home) {
    land(outer, home, station);
  }
}

/**
 * Hand the element to its home once the flight is over. A home that moves
 * while the picture flies to it (the cell, as the sheet grows) retargets the
 * box's size transition, so wait until nothing is running any more.
 */
function land(outer: HTMLElement, home: HTMLElement, station: Station) {
  const ticket = flight;
  const settle = () => {
    // A newer journey has taken over.
    if (ticket !== flight) {
      return;
    }
    const flying = [...outer.getAnimations(), ...flyer(outer).getAnimations()];
    if (flying.length) {
      void Promise.allSettled(flying.map((animation) => animation.finished)).then(settle);
    } else if (home.isConnected && !isFullscreen()) {
      moveInto(home);
      park(outer, station);
    }
  };
  settle();
}

/**
 * Follow whether a stage is in view. Where CSS scroll-triggered animations
 * exist, the stage's own `timeline-trigger` decides (player.css), and a 1ms
 * sentinel animation it plays tells the engine which way it went; elsewhere an
 * IntersectionObserver does, with the same hysteresis. Returns the stop.
 */
export function watchStage(room: HTMLElement) {
  const frame = room.querySelector('[data-stage-frame]')!;
  // Seed from geometry: on a page that just arrived the trigger has not run.
  stageOutOfView.value = !halfInView(frame);

  if (CSS.supports('timeline-trigger', '--t view()')) {
    const onTrigger = (event: AnimationEvent) => {
      if (event.target !== room || event.animationName !== 'player-stage-sentinel') {
        return;
      }
      const sentinel = room
        .getAnimations()
        .find((animation) => (animation as CSSAnimation).animationName === 'player-stage-sentinel');
      stageOutOfView.value = !sentinel || sentinel.playbackRate < 0;
    };
    room.addEventListener('animationstart', onTrigger);
    room.addEventListener('animationend', onTrigger);
    return () => {
      room.removeEventListener('animationstart', onTrigger);
      room.removeEventListener('animationend', onTrigger);
      stageOutOfView.value = false;
    };
  }

  if (!('IntersectionObserver' in window)) {
    return () => {};
  }
  const observer = new IntersectionObserver(
    ([entry]) => {
      if (entry.intersectionRatio >= 0.5) {
        stageOutOfView.value = false;
      } else if (entry.intersectionRatio < 0.25) {
        stageOutOfView.value = true;
      }
    },
    { threshold: [0, 0.25, 0.5, 0.75] }
  );
  observer.observe(frame);
  return () => {
    observer.disconnect();
    stageOutOfView.value = false;
  };
}

function syncRootState() {
  const root = document.documentElement.dataset;
  const episode = currentEpisode.value;
  root.episode = episode?.id ?? '';
  root.playing = String(isPlaying.value);
  root.medium = activeMedium.value;
  root.host = mediaHost.value;
  root.hasVideo = String(Boolean(episode?.video));
  root.mini = miniClosed.value ? 'closed' : 'open';
  // Where the picture is (a phone makes room under a floating one).
  root.picture = episode ? mediaStation.value : '';
  // A phone's screen (state.ts's one phone query), for the player's styles.
  document.documentElement.toggleAttribute('data-phone', phoneScreen.value);
}

/** Start the engine once; safe to call from every island. */
export function startEngine() {
  if (started || typeof window === 'undefined') {
    return;
  }
  started = true;
  element = createElement();
  installShortcuts();
  document.addEventListener('fullscreenchange', () => {
    if (element && !isFullscreen()) {
      element.controls = false;
      placeMedia('again');
    }
  });
  startStageLight(() => element);
  const outer = box();
  if (outer) {
    startPip(outer, placeMedia);
  }
  document.addEventListener(
    'click',
    (event) => {
      const art = (event.target as Element)
        .closest?.('.play-toggle')
        ?.closest('[data-episode-row]')
        ?.querySelector('img');
      launch = art?.getBoundingClientRect() ?? null;
    },
    true
  );
  // A shell layout change (the sidebar folding) carries the picture and the
  // stage it plays on to their new places.
  registerFlipTargets(() => [
    outer && outer.dataset.parked === undefined ? flyer(outer) : null,
    document.querySelector<HTMLElement>('.stage[data-current] [data-stage-frame]')
  ]);

  effect(() => {
    const episode = currentEpisode.value;
    if (!episode) {
      return;
    }
    if (failure.value && failure.value.id !== episode.id) {
      endStandIn();
      failure.value = null;
    }
    const medium = activeMedium.value;
    // Nothing of it loads: that waits for Play, or a choice of medium.
    if (failure.value?.of === 'episode') {
      return;
    }
    if (load?.id !== episode.id || load.medium !== medium || load.failed) {
      void loadSource(episode, medium);
    }
  });

  // An episode's chapters arrive after its metadata was set.
  effect(() => {
    const episode = currentEpisode.peek();
    if (chapters.value.length && episode) {
      setMediaSession(episode);
    }
  });

  // Re-home whenever anything that decides the home changes.
  effect(() => {
    void currentEpisode.value;
    void activeMedium.value;
    void stageOutOfView.value;
    void isPlaying.value;
    void miniClosed.value;
    void pipCorner.value;
    void pictureDocked.value;
    void playerExpanded.value;
    placeMedia();
  });

  // The artwork stands in for the picture whenever there is none to show.
  effect(() => {
    const image = currentEpisode.value?.image;
    box()?.style.setProperty('--art', image ? `url(${JSON.stringify(image)})` : 'none');
  });

  effect(() => {
    if (!element || !currentEpisode.value) {
      return;
    }
    if (isPlaying.value) {
      const episode = currentEpisode.value;
      const source = load;
      if (!source || source.failed) {
        // Its source ran out of retries: Play loads it again.
        failure.value = null;
        void loadSource(episode, activeMedium.peek());
      } else {
        // Loaded already, and paused: a link's moment is still to go to.
        // So is the listener's own place, when the file ended before its clip.
        const spent = clip.peek()?.phase === 'over' && element.ended;
        if (spent) {
          clip.value = null;
        }
        if (source.id === episode.id) {
          if (!followLink(episode.id) && spent) {
            seek(resumePoint(episode.id));
          }
        }
        // Mid-swap, begin() plays the new source once it is ready.
        if (!swapping()) {
          safePlay(element);
        }
      }
    } else if (element.paused) {
      savedPlace.value = lastPlace;
    } else {
      // (Its `pause` event saves the place, and shows it.)
      element.pause();
    }
    if ('mediaSession' in navigator) {
      navigator.mediaSession.playbackState = isPlaying.value ? 'playing' : 'paused';
    }
  });

  effect(() => {
    if (element) {
      element.muted = isMuted.value;
    }
  });

  // Mirror which episode and how it plays onto <html> (it changes rarely), so
  // pure CSS can respond without hydrating anything. The clock itself is
  // published by publish.ts.
  effect(syncRootState);

  effect(() => {
    const target = seekTo.value;
    if (target === null || !element) {
      return;
    }
    seekTo.value = null;
    seek(target);
    // Within the tap, before the source is ready: Safari refuses a later play().
    isPlaying.value = true;
  });

  // Client-side navigation. The box persists, and its view transition group
  // shows it live, so the picture flies across the page change like any
  // other journey. Before the swap, a picture on the old page's stage steps
  // into the box (keeping it in the document, so it keeps playing) at the
  // size it had; the flight starts once the new page is in, as rendering
  // resumes, from where it was on the old page.
  document.addEventListener('astro:before-swap', () => {
    launch = null;
    const outer = box();
    if (outer && element?.parentElement?.closest('[data-media-slot]')) {
      departure = element.getBoundingClientRect();
      outer.style.width = `${departure.width}px`;
      outer.style.height = `${departure.height}px`;
      moveInto(outer.querySelector('[data-media-dock]')!);
    }
  });
  document.addEventListener('astro:after-swap', () => {
    // The swap replaces <html> attributes with the new document's.
    syncRootState();
    placeMedia();
  });
}

