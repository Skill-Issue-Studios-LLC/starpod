/**
 * A damped spring, solved once and baked into CSS `linear()`, so a transition
 * can set off at the speed the last one (or a hand) had. Pure.
 */

export interface Spring {
  /** The offset the transition starts from; it plays to 0. */
  from: number;
  ms: number;
  easing: string;
}

/** Seconds the undamped spring takes to swing once. */
const RESPONSE = 0.42;
const OMEGA = (2 * Math.PI) / RESPONSE;
const HZ = 60;
const LONGEST = 2;
/** Closer than this (px) to the target, it has landed. */
const LANDED = 0.4;
/** The furthest (px) a throw at a near target carries past it. */
const PAST = 16;

/**
 * The motion is linear in where it starts and how fast, so one table per
 * damping holds every spring: frame i is `offset * at[i] + velocity * kick[i]`.
 */
function table(zeta: number) {
  const at: Array<number> = [];
  const kick: Array<number> = [];
  const decay = zeta * OMEGA;
  const swing = OMEGA * Math.sqrt(1 - zeta * zeta);
  for (let i = 0; i <= LONGEST * HZ; i++) {
    const t = i / HZ;
    const fade = Math.exp(-decay * t);
    const sin = swing ? Math.sin(swing * t) / swing : t;
    at.push(fade * (Math.cos(swing * t) + decay * sin));
    kick.push(fade * sin);
  }
  return { at, kick };
}
const LIGHT = table(0.86);
const CRITICAL = table(1);

function bake(
  { at, kick }: typeof LIGHT,
  offset: number,
  velocity: number,
  past: number
): Spring {
  // With no distance to play, the easing has nothing to scale: start half a
  // pixel out, on the side that sends the throw through its target.
  const from = Math.abs(offset) < 0.5 ? (velocity > 0 ? -0.5 : 0.5) : offset;
  const far = Math.abs(from);
  if (velocity * from < 0) {
    let most = Infinity;
    for (let i = 1; i < kick.length && kick[i]! > 0; i++) {
      most = Math.min(most, (past + far * at[i]!) / kick[i]!);
    }
    velocity =
      Math.sign(velocity) * Math.min(Math.abs(velocity), Math.max(0, most));
  }
  const left = (i: number) => from * at[i]! + velocity * kick[i]!;
  let end = at.length - 1;
  while (end > 12 && Math.abs(left(end - 1)) < LANDED) {
    end--;
  }
  const stops = [0];
  for (let i = 1; i < end; i++) {
    stops.push(Math.round((1 - left(i) / from) * 1e5) / 1e5);
  }
  return {
    from,
    ms: Math.round((end / HZ) * 1000),
    easing: `linear(${stops.join(',')},1)`
  };
}

/**
 * From `offset` px off the target, moving at `velocity` px/s, to the target,
 * settling lightly. `firm` takes the damping resize() has, for a box that
 * changes size on the way: what sits on its far edge moves by position alone,
 * and only one damping keeps the two together. `room` is how far (px) it may
 * pass its target, if that is less than it would.
 */
export function glide(
  offset: number,
  velocity: number,
  firm = false,
  room = Infinity
): Spring {
  // A long flight settles past its target by half a percent of its length on
  // its own; leave room for that.
  const past = Math.max(PAST, Math.abs(offset) / 100);
  return bake(
    firm || room < past ? CRITICAL : LIGHT,
    offset,
    velocity,
    Math.min(past, room)
  );
}

/**
 * The same for a length now `size` px long: it never passes its target, and
 * one still shrinking turns round before it has lost half of what is left.
 */
export function resize(offset: number, velocity: number, size: number): Spring {
  return bake(CRITICAL, offset, Math.max(velocity, -size * OMEGA), 0);
}
