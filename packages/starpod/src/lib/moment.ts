import { formatClock } from './seek-chip.mjs';

export { formatClock };

/**
 * A place in an episode that a link can name, in whole seconds. With an
 * `end` it is a clip.
 */
export interface Moment {
  start: number;
  end?: number;
}

const UNITS = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)(?:\.\d+)?s?)?$/i;
const CLOCK = /^(?:(\d+):)?(\d+):(\d{1,2})$/;

/** Seconds from `754`, `754s`, `12m34s`, `1h2m3s`, `12:34` or `1:02:03`. */
export function parseTime(value: string | null | undefined): number | undefined {
  const text = value?.trim();
  const match = text ? (UNITS.exec(text) ?? CLOCK.exec(text)) : null;
  if (!match) {
    return undefined;
  }
  const [hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  const total = hours! * 3600 + minutes! * 60 + seconds!;
  return Number.isSafeInteger(total) ? total : undefined;
}

/** The moment a page's query names: `?t=754`, or the clip `?t=754&end=790`. */
export function readMoment(search: string): Moment | undefined {
  const query = new URLSearchParams(search);
  const start = parseTime(query.get('t'));
  if (start === undefined) {
    return undefined;
  }
  const end = parseTime(query.get('end'));
  return end !== undefined && end > start ? { start, end } : { start };
}

/** The link to `moment` on an episode's page (to the page itself without one). */
export function momentUrl(page: string | URL, moment?: Moment, hash = ''): string {
  const url = new URL(page);
  url.search = '';
  url.hash = hash;
  if (moment) {
    url.searchParams.set('t', String(Math.floor(moment.start)));
    if (moment.end !== undefined) {
      url.searchParams.set('end', String(Math.ceil(moment.end)));
    }
  }
  return url.href;
}

/** `12:34`, or `12:34 to 13:10` for a clip. */
export function formatMoment({ start, end }: Moment): string {
  return end === undefined
    ? formatClock(start)
    : `${formatClock(start)} to ${formatClock(end)}`;
}
