/**
 * PropFLIP, the script half. A typed port of Adam Argyle's PropFLIP kit
 * (https://nerdy.dev/prop-flip); the styles are in ./propflip.css.
 *
 * Elements that flip carry the `PropFLIP` class. The invert is written to
 * four typed custom properties (--tx, --ty, --sx, --sy) and the play is a CSS
 * transition, so a flip is interruptible and composes with any layout
 * transition listed in `--also` (the anchored-auto-layout hybrid).
 *
 * A flight that is interrupted, or let go of by a hand (fling()), keeps the
 * speed it had: its next one plays on a spring (./spring.ts) through the
 * `--carry-*` properties instead of the designed curve.
 *
 * Client-only at call time. Importing it on the server is safe.
 */

import { glide, resize } from './spring';
import type { Point } from './trail';

export interface FlipProps {
  tx: number;
  ty: number;
  sx: number;
  sy: number;
}

export interface FlipRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface FlipMove {
  el: HTMLElement;
  first: FlipRect;
  last: FlipRect;
  moving?: boolean;
  delay?: number;
  /** How fast it was going (px/s: across, down, width, height), if it carries that on. */
  speed?: FlipProps;
}

export interface FlipOptions {
  /** Element to measure relative to (a counter-scaled wrapper). */
  frame?: (el: HTMLElement) => Element | null | undefined;
  /** Milliseconds between each moving element. */
  stagger?: number;
  /** Animate even if the layout box didn't change (a drag release). */
  force?: boolean | ((el: HTMLElement) => boolean);
  /** Sort moving elements before staggering. */
  order?: (a: HTMLElement, b: HTMLElement) => number;
  /**
   * Interrupted flights keep their speed (the default). `false` where the
   * boxes keep time with something that doesn't, and would come apart.
   */
  carry?: boolean;
  /**
   * How far (px) a flight that keeps its speed may pass its target, where
   * there is something to run into. Asked once the update has run.
   */
  room?: () => number;
}

function setProps(el: HTMLElement, { tx, ty, sx, sy }: FlipProps) {
  el.style.setProperty('--tx', String(tx));
  el.style.setProperty('--ty', String(ty));
  el.style.setProperty('--sx', String(sx));
  el.style.setProperty('--sy', String(sy));
}

const IDENTITY: FlipProps = { tx: 0, ty: 0, sx: 1, sy: 1 };

/** True when the visitor (or `<html data-motion="reduce">`) asks for less motion. */
export function reducedMotion(): boolean {
  return (
    globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ||
    document.documentElement.dataset.motion === 'reduce'
  );
}

/**
 * The page's `--slomo`, the factor every duration is scaled by: 0 under
 * reduced motion (propflip.css), so a wait timed to a transition ends at once.
 */
export function slomo(el: Element = document.documentElement): number {
  const s = parseFloat(getComputedStyle(el).getPropertyValue('--slomo'));
  return Number.isNaN(s) ? 1 : s;
}

/** The current (possibly mid-transition) values of the four props. */
export function props(el: Element): FlipProps {
  const cs = getComputedStyle(el);
  const n = (k: string, d: number) => {
    const v = parseFloat(cs.getPropertyValue(k));
    return Number.isFinite(v) ? v : d;
  };
  return { tx: n('--tx', 0), ty: n('--ty', 0), sx: n('--sx', 1), sy: n('--sy', 1) };
}

function rect(el: Element, frame?: Element | null): FlipRect {
  const r = el.getBoundingClientRect();
  if (!frame) {
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }
  const f = frame.getBoundingClientRect();
  return { left: r.left - f.left, top: r.top - f.top, width: r.width, height: r.height };
}

/** A visual rect minus the element's own PropFLIP transform: its layout box. */
export function strip(v: FlipRect, p: FlipProps): FlipRect {
  return {
    left: v.left - p.tx,
    top: v.top - p.ty,
    width: v.width / p.sx,
    height: v.height / p.sy
  };
}

export function layoutRect(el: Element, frame?: Element | null): FlipRect {
  return strip(rect(el, frame), props(el));
}

function close(a: FlipRect, b: FlipRect, eps = 0.5) {
  return (
    Math.abs(a.left - b.left) < eps &&
    Math.abs(a.top - b.top) < eps &&
    Math.abs(a.width - b.width) < eps &&
    Math.abs(a.height - b.height) < eps
  );
}

function inFlight(p: FlipProps) {
  return (
    Math.abs(p.tx) > 0.5 ||
    Math.abs(p.ty) > 0.5 ||
    Math.abs(p.sx - 1) > 0.005 ||
    Math.abs(p.sy - 1) > 0.005
  );
}

const AXES = ['tx', 'ty', 'sx', 'sy'] as const;
/** Below this (px/s) there is nothing worth carrying. */
const STILL = 60;
/** How far back (ms) a running transition is read to tell its speed. */
const LOOK_BACK = 8;

/** Progress per second of a running transition, by its timing: parts that fly together share it. */
type Rates = Map<string, number>;

/** Only the browser knows where its easing is: ask a detached copy of the timing, twice. */
function rate(animation: Animation, rates: Rates) {
  const now = Number(animation.currentTime);
  const back = Math.min(now, LOOK_BACK);
  if (animation.playState !== 'running' || !(back >= 1)) {
    return 0;
  }
  const timing = animation.effect!.getTiming();
  const key = [now, timing.delay, timing.duration, timing.easing].join();
  let found = rates.get(key);
  if (found === undefined) {
    const probe = new Animation(new KeyframeEffect(null, null, { ...timing, fill: 'both' }));
    const at = (ms: number) => {
      probe.currentTime = ms;
      return probe.effect!.getComputedTiming().progress ?? 0;
    };
    found = ((at(now) - at(now - back)) / back) * 1000;
    // Chromium keeps a paused animation for as long as the document lives.
    probe.cancel();
    rates.set(key, found);
  }
  return found;
}

/** How fast `el`, whose layout box is `box`, is flying now (px/s on every axis). */
function speedOf(el: HTMLElement, box: FlipRect, rates: Rates): FlipProps {
  const speed: FlipProps = { tx: 0, ty: 0, sx: 0, sy: 0 };
  // (jsdom has neither.)
  if (!el.getAnimations || typeof KeyframeEffect === 'undefined') {
    return speed;
  }
  for (const animation of el.getAnimations()) {
    const name = (animation as CSSTransition).transitionProperty;
    const axis = AXES.find((key) => name === `--${key}`);
    if (axis) {
      const [from, to] = (animation.effect as KeyframeEffect).getKeyframes();
      speed[axis] = (Number(to![name]) - Number(from![name])) * unit(axis, box) * rate(animation, rates);
    }
  }
  return speed;
}

/** What one unit of an axis is on screen: a pixel, or the box's own width or height. */
const unit = (axis: keyof FlipProps, box: FlipRect) =>
  axis === 'sx' ? box.width : axis === 'sy' ? box.height : 1;

const flung = new WeakMap<HTMLElement, Point>();

/**
 * A hand lets go of `el` at this speed (px/s). The flip made in the same
 * event sets off with it; a release that flips nothing throws nothing.
 */
export function fling(el: HTMLElement, speed: Point) {
  flung.set(el, speed);
  queueMicrotask(() => flung.delete(el));
}

/** The speed `el` brings to its next flight: the hand's that threw it, or its own. */
function momentum(el: HTMLElement, p: FlipProps, box: FlipRect, rates: Rates) {
  const thrown = flung.get(el);
  if (thrown) {
    flung.delete(el);
    return Math.hypot(thrown.x, thrown.y) > STILL
      ? { tx: thrown.x, ty: thrown.y, sx: 0, sy: 0 }
      : undefined;
  }
  return inFlight(p) ? speedOf(el, box, rates) : undefined;
}

const carries = (speed: FlipProps) => AXES.some((axis) => Math.abs(speed[axis]) > STILL);

function clearCarry(el: HTMLElement) {
  for (const axis of AXES) {
    el.style.removeProperty(`--carry-${axis}-d`);
    el.style.removeProperty(`--carry-${axis}-e`);
  }
}

const resizes = (a: FlipRect, b: FlipRect) =>
  Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5;

/**
 * Put `el` on springs from `from` to `to` at `speed`; `firm` when anything in
 * its flip changes size, `room` as in FlipOptions. Returns where they start.
 */
function spring(
  el: HTMLElement,
  { from, to, size, speed }: { from: FlipProps; to: FlipProps; size: FlipRect; speed: FlipProps },
  scale: number,
  firm: boolean,
  room?: number
): FlipProps {
  const start = { ...from };
  for (const axis of AXES) {
    const sized = axis === 'sx' || axis === 'sy';
    const px = unit(axis, size);
    const offset = (from[axis] - to[axis]) * px;
    // The stylesheet scales the spring's time by --slomo, so its speed here.
    const velocity = speed[axis] * scale;
    if (Math.abs(offset) < 0.5 && (sized || Math.abs(velocity) < STILL)) {
      continue;
    }
    const baked = sized
      ? resize(offset, velocity, from[axis] * px)
      : glide(offset, velocity, firm, room);
    start[axis] = to[axis] + baked.from / px;
    el.style.setProperty(`--carry-${axis}-d`, `${baked.ms}ms`);
    el.style.setProperty(`--carry-${axis}-e`, baked.easing);
  }
  return start;
}

type FlipListener = (moves: FlipMove[]) => void;
const listeners = new Set<FlipListener>();

/** Hear about every committed flip. Returns the unsubscribe. */
export function onFlip(fn: FlipListener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function commit(moves: FlipMove[], room?: number) {
  if (!moves.length) {
    return;
  }
  // All of a flip's interrupted boxes take the spring, or none does: parts of
  // one card on different curves would come apart.
  const carried = moves.some(({ speed }) => speed && carries(speed));
  const firm = moves.some(({ speed, first, last }) => speed && resizes(first, last));
  const scale = carried ? slomo() : 1;
  // Hold only the flip's own four: whatever its `--also` lists (a layout
  // transition the update just started) keeps running.
  for (const { el, first, last, speed } of moves) {
    el.style.transition = 'var(--also, visibility 0s)';
    clearCarry(el);
    const from = {
      tx: first.left - last.left,
      ty: first.top - last.top,
      sx: last.width ? first.width / last.width : 1,
      sy: last.height ? first.height / last.height : 1
    };
    setProps(
      el,
      carried && speed ? spring(el, { from, to: IDENTITY, size: last, speed }, scale, firm, room) : from
    );
  }
  void document.body.offsetHeight; // commit the lie
  for (const { el, delay } of moves) {
    el.style.transition = '';
    el.style.setProperty('--flip-delay', `${delay || 0}ms`);
    setProps(el, IDENTITY);
  }
  listeners.forEach((fn) => fn(moves));
}

/**
 * A flip never cancels a running transition to measure: it reads each element's live --tx/--ty/--sx/--sy, strips that
 * transform from its rect to find the layout box, then inverts from the exact
 * pixels on screen. Elements already in flight never get a stagger re-applied.
 *
 * Targets must not nest: each is inverted on its own, so a child flipped with
 * its parent would carry the parent's invert twice.
 */
export function flip(
  targets: Iterable<HTMLElement | null | undefined>,
  update: () => void = () => {},
  opts: FlipOptions = {}
): FlipMove[] {
  const els = [...targets].filter((el): el is HTMLElement => Boolean(el));
  if (reducedMotion()) {
    update();
    // Reset with transitions off: `data-motion="reduce"` alone doesn't stop
    // the stylesheet's, so a held box would otherwise glide home.
    els.forEach((el) => {
      el.style.transition = 'none';
      clearCarry(el);
      setProps(el, IDENTITY);
    });
    if (els.length) {
      void document.body.offsetHeight;
    }
    els.forEach((el) => (el.style.transition = ''));
    return [];
  }
  const rates: Rates = new Map();
  const before = els.map((el) => {
    const f = opts.frame?.(el) || null;
    const p = props(el);
    const v = rect(el, f);
    const l = strip(v, p);
    const speed = opts.carry === false ? undefined : momentum(el, p, l, rates);
    return { el, f, p, v, l, speed };
  });
  update();
  const moves: FlipMove[] = [];
  for (const b of before) {
    if (!b.el.isConnected) {
      continue;
    }
    const last = strip(rect(b.el, b.f), b.p);
    if (!last.width || !last.height || !b.v.width || !b.v.height) {
      continue;
    }
    const forced = typeof opts.force === 'function' ? opts.force(b.el) : opts.force;
    if (!forced && close(b.l, last)) {
      continue;
    }
    moves.push({
      el: b.el,
      first: b.v,
      last,
      moving: Boolean(b.speed) || inFlight(b.p),
      speed: b.speed
    });
  }
  if (opts.order) {
    const order = opts.order;
    moves.sort((a, b) => order(a.el, b.el));
  }
  // Stagger only things at rest: re-delaying a box that's mid-flight would
  // freeze it in place on every interrupt.
  moves.forEach((m, i) => (m.delay = m.moving ? 0 : (opts.stagger || 0) * i));
  commit(moves, opts.room?.());
  return moves;
}

/** Animate an element from an arbitrary visual rect to wherever layout has it. */
export function flipFrom(
  el: HTMLElement,
  first: FlipRect,
  { carry }: Pick<FlipOptions, 'carry'> = {}
) {
  if (reducedMotion()) {
    return;
  }
  const p = props(el);
  const last = strip(rect(el), p);
  // Nothing to scale from or to: a box with no size isn't on screen.
  if (!first.width || !first.height || !last.width || !last.height) {
    return;
  }
  const speed =
    carry === false ? undefined : momentum(el, p, strip(first, p), new Map());
  commit([{ el, first, last, speed }]);
}

/** Fly an element to somewhere layout doesn't have it, from where its pixels are. */
export function flyTo(el: HTMLElement, to: FlipProps) {
  const from = props(el);
  const size = layoutRect(el);
  const speed = momentum(el, from, size, new Map());
  const scale = slomo();
  clearCarry(el);
  if (speed && carries(speed)) {
    // Held first, or the browser takes the new flight for this one reversing
    // and shortens it.
    el.style.transition = 'var(--also, visibility 0s)';
    setProps(el, spring(el, { from, to, size, speed }, scale, from.sx !== to.sx || from.sy !== to.sy));
    void el.offsetHeight;
    el.style.transition = '';
  }
  setProps(el, to);
}

/** Freeze an element where its pixels are right now (a drag pickup mid-flight). */
export function hold(el: HTMLElement): FlipProps {
  const p = props(el);
  el.style.transition = 'none';
  clearCarry(el);
  setProps(el, p);
  return p;
}

export function nudge(el: HTMLElement, p: FlipProps) {
  setProps(el, p);
}

/*
  Layout flips across features. A feature registers a collector for the boxes
  it wants carried through any shell-level layout change (visible episode
  cards, the stage frame…); whoever changes the layout (the sidebar toggle, a
  view switch) wraps the change in flipLayout() and every registered box
  glides to its new place.
*/
type Collector = () => Iterable<HTMLElement | null | undefined>;
export interface FlipTargetOptions {
  /**
   * Runs after the layout change and before the new boxes are measured: the
   * place for a feature to write sizes it derives from the new layout (its
   * own ResizeObserver's work, done now), so the flip measures where its
   * boxes will really be rather than one frame stale.
   */
  settle?: () => void;
  /**
   * Measure this feature's boxes in the viewport, not against the frame the
   * caller passes (the page column): for a feature that scrolls in settle()
   * to hold the reader's place, which a frame-relative box can't see.
   */
  viewport?: boolean;
}
const registrations = new Set<{ collect: Collector } & FlipTargetOptions>();

/** Register boxes to carry through shell-level layout changes. Returns the unregister. */
export function registerFlipTargets(collect: Collector, opts: FlipTargetOptions = {}) {
  const registration = { collect, ...opts };
  registrations.add(registration);
  return () => registrations.delete(registration);
}

/**
 * Run a layout change and flip every registered box (plus `extra`) through
 * it. The boxes ride the page column's own glide, on one clock, so nothing
 * here carries its speed.
 */
export function flipLayout(
  mutate: () => void,
  opts: FlipOptions & { extra?: Iterable<HTMLElement | null | undefined> } = {}
): FlipMove[] {
  const all = [...registrations];
  const inViewport = new Set<HTMLElement | null | undefined>();
  const targets = all.flatMap(({ collect, viewport }) => {
    const els = [...collect()];
    if (viewport) {
      els.forEach((el) => inViewport.add(el));
    }
    return els;
  });
  return flip(
    [...targets, ...(opts.extra ?? [])],
    () => {
      mutate();
      all.forEach(({ settle }) => settle?.());
    },
    { carry: false, ...opts, frame: (el) => (inViewport.has(el) ? null : opts.frame?.(el)) }
  );
}
