/**
 * A hand's recent path, and the throw it makes on letting go: its speed is
 * the last 100ms of movement, and a hand that stopped before lifting threw
 * nothing.
 */

export interface Point {
  x: number;
  y: number;
}

type Sample = Pick<PointerEvent, 'timeStamp' | 'clientX' | 'clientY'>;

const WINDOW = 100;
const RESTED = 80;
/** Milliseconds a throw coasts after the hand lets go. */
const COAST = 220;

/** Where something at `at`, let go at `velocity` px/s, would come to rest. */
export const coast = (at: number, velocity: number) =>
  at + (velocity * COAST) / 1000;

/** Follow a pointer from its press. */
export function trail(press: Sample) {
  const samples = [press];
  return {
    add(sample: Sample) {
      samples.push(sample);
      while (
        samples.length > 2 &&
        sample.timeStamp - samples[0]!.timeStamp > WINDOW
      ) {
        samples.shift();
      }
    },
    /** Pixels per second, for a hand that lets go at `now` (an event's timeStamp). */
    velocity(now: number): Point {
      const first = samples[0]!;
      const last = samples.at(-1)!;
      const seconds = (last.timeStamp - first.timeStamp) / 1000;
      return seconds > 0 && now - last.timeStamp < RESTED
        ? {
            x: (last.clientX - first.clientX) / seconds,
            y: (last.clientY - first.clientY) / seconds
          }
        : { x: 0, y: 0 };
    }
  };
}

export type Trail = ReturnType<typeof trail>;
