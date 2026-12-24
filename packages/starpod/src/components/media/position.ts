/**
 * Where the visitor left each episode. The media engine saves it; play
 * controls and the explorer read it. It imports nothing, so any script can
 * use it without loading the engine.
 */
export const POSITION_PREFIX = 'starpod:pos:';
/**
 * When the visitor last listened to each episode, with the place that was
 * saved then: `754@1766600000000`. An older version still open in a tab moves
 * the place alone, and either write can fail, so a time counts only beside
 * the place it names.
 */
export const HEARD_PREFIX = 'starpod:heard:';

/** The visitor is listening to this episode now. */
export function markHeard(id: string) {
  try {
    const place = localStorage.getItem(POSITION_PREFIX + id);
    if (place !== null) {
      localStorage.setItem(HEARD_PREFIX + id, `${place}@${Date.now()}`);
    }
  } catch {
    // Storage unavailable: resuming is a nicety, never a requirement.
  }
}

/**
 * Save where the visitor is in an episode, and that they are there now. A
 * place saved again unchanged (a paused page reloading or closing) is not
 * listening, so it keeps its time. Returns the place, or undefined when it
 * could not be saved.
 */
export function savePosition(id: string, seconds: number): number | undefined {
  const place = Math.floor(seconds);
  try {
    if (localStorage.getItem(POSITION_PREFIX + id) !== String(place)) {
      localStorage.setItem(POSITION_PREFIX + id, String(place));
      markHeard(id);
    }
    return place;
  } catch {
    // As above.
    return undefined;
  }
}

/** Where the visitor left this episode, in seconds (0 if never played). */
export function readPosition(id: string): number {
  try {
    // Storage may hold anything: only a real place in an episode counts.
    const seconds = Number(localStorage.getItem(POSITION_PREFIX + id));
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  } catch {
    return 0;
  }
}

/** Less than this into an episode starts it over rather than resuming. */
export const RESUME_MIN_SECONDS = 30;

/**
 * Where playing this episode starts: where it was left, once that is past
 * the first half minute; otherwise 0. The engine and every label share it.
 */
export function resumePoint(id: string): number {
  const seconds = readPosition(id);
  return seconds > RESUME_MIN_SECONDS ? seconds : 0;
}

/**
 * When an episode counts as left off: stopped more than `edge` seconds from
 * either end, and not heard for `away` milliseconds. Three hours is longer
 * than a meal, a meeting or a movie, which a listener comes back from with
 * the thread still in hand, and shorter than a workday between two commutes.
 */
export const LEFT_OFF = { edge: 60, away: 3 * 60 * 60 * 1000 };

/**
 * Where the visitor left this episode off, or 0. A place whose time is not
 * known (an older version saved it) is never one: it may be from a minute ago.
 * EpisodeStage.astro asks the same before first paint, on a full load.
 */
export function leftOffAt(id: string, duration = Infinity): number {
  const seconds = readPosition(id);
  let heard = 0;
  try {
    const [place, time] = (localStorage.getItem(HEARD_PREFIX + id) ?? '').split('@');
    heard = place === localStorage.getItem(POSITION_PREFIX + id) ? Number(time) : 0;
  } catch {
    // No storage: nothing was saved either.
  }
  return heard > 0 &&
    Date.now() - heard >= LEFT_OFF.away &&
    seconds > LEFT_OFF.edge &&
    seconds < (duration || Infinity) - LEFT_OFF.edge
    ? seconds
    : 0;
}
