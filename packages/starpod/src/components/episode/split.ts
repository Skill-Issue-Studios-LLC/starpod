/*
  The episode stage, split: the picture and its meta on one side, the live
  transcript on the other, and one divider between them that is the only
  anchor. Both sides are anchored to the divider, so the
  only layout state is one number: where it is (--ep-x). Dragging writes that
  number and nothing animates; letting go projects the throw, picks the snap
  stop it was heading for and flip()s the DIVIDER there at the hand's speed.
  The sides ride the gliding line because anchor() follows its anchor's
  transform, and the picture, anchored to its slot on the near side, resizes
  for real. Grab it mid-glide and the layout freezes on the pixels you caught.

  The chosen stop is the state, not a fraction of the stage: as the window
  narrows or widens the divider keeps to that stop. Only a free drag holds a
  fraction.

  Desktop only, and only where anchored-auto-layout's typed attr() works;
  everywhere else the stage keeps its grid.
*/
import { fling, flip } from '../../motion/propflip';
import { coast, trail, type Trail } from '../../motion/trail';

const A = 'data-⚓️-';
const KEY = 'starpod:split';
/** Share of the stage the picture side takes at each stop. */
const STOPS = { read: 0.36, balanced: 0.52, watch: 0.66 } as const;
type Stop = keyof typeof STOPS;
/** Where the divider starts at `watch` when nothing has been chosen. */
const WATCH_FIRST = '(pointer: coarse) and (max-width: 1180px)';
const SIDE_MIN = 280;
const SCRIPT_MIN = 240;

// Each side spans from a stage edge to the divider.
const RECIPE = {
  side: { 'pin-leading': '', 'pin-top': '', before: '--ep-split' },
  script: { after: '--ep-split', 'pin-trailing': '', 'pin-y': '' }
};

const clamp = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, v));
const nearest = (v: number, stops: Array<number>) =>
  stops.reduce((a, b) => (Math.abs(b - v) < Math.abs(a - v) ? b : a));

const KEYS = Object.keys(STOPS) as Array<Stop>;

/** The saved choice: a stop, or a free share of the stage. */
function readChoice(): { chosen: Stop | null; share: number } {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(KEY);
  } catch {
    // No storage: the default.
  }
  if (KEYS.includes(saved as Stop)) {
    return { chosen: saved as Stop, share: STOPS[saved as Stop] };
  }
  const share = Number(saved);
  if (!(share > 0 && share < 1)) {
    // Nothing chosen yet: the middle, or `watch` on a touch screen up to a
    // tablet's width, where the middle leaves the picture small.
    const first = matchMedia(WATCH_FIRST).matches ? 'watch' : 'balanced';
    return { chosen: first, share: STOPS[first] };
  }
  // Saved as a share before stops were kept by name.
  return { chosen: KEYS.find((key) => STOPS[key] === share) ?? null, share };
}

function saveChoice(chosen: Stop | null, share: number) {
  try {
    localStorage.setItem(KEY, chosen ?? share.toFixed(3));
  } catch {
    // No storage: the choice lasts for this page.
  }
}

let stop: AbortController | undefined;

/** How far down the page the router has just put the reader back, or 0. */
function returnedTo(): number {
  const place = Number(history.state?.scrollY) || 0;
  const { scrollHeight } = document.documentElement;
  const there =
    Math.abs(scrollY - place) < 2 || scrollY + innerHeight > scrollHeight - 2;
  return there ? place : 0;
}

function init() {
  stop?.abort();
  const stage = document.querySelector<HTMLElement>('[data-stage][data-split]');
  const divider = stage?.querySelector<HTMLElement>('.ep-split');
  const side = stage?.querySelector<HTMLElement>('.stage-side');
  const script = stage?.querySelector<HTMLElement>('.stage-script');
  if (
    stage &&
    divider &&
    side &&
    script &&
    CSS.supports('anchor-name', 'attr(data-a type(<custom-ident>))')
  ) {
    split(stage, divider, side, script);
  }
}

function split(
  stage: HTMLElement,
  divider: HTMLElement,
  side: HTMLElement,
  script: HTMLElement
) {
  stop = new AbortController();
  const { signal } = stop;
  const wide = matchMedia('(min-width: 1024px)');
  let { chosen, share } = readChoice();
  let on = false;

  const width = () => stage.clientWidth;
  const range = () =>
    [SIDE_MIN, Math.max(SIDE_MIN, width() - SCRIPT_MIN)] as const;
  const stops = () =>
    KEYS.map((key) => clamp(STOPS[key] * width(), ...range()));
  // Where the divider is: the chosen stop, or the free share.
  const position = () =>
    clamp((chosen ? STOPS[chosen] : share) * width(), ...range());

  // Reported straight after layout, in the same frame: the stage's width
  // (the divider keeps its share of it) and the picture side's height (the
  // side is anchored and out of flow, so the stage takes its height from it).
  // The width comes from a gauge across the stage, not the stage itself, and
  // the height from the side's parts, not the side: an observer callback
  // that resizes an ancestor of, or a peer of, what it was told about leaves
  // that change undelivered for the frame ("ResizeObserver loop completed
  // with undelivered notifications"), and here a width moves the side and a
  // height resizes the stage. The gauge is a child of the stage, so the
  // side's parts are deeper than it, and neither depends on the stage's
  // height. While the sidebar's divider is held (`html[data-rail-held]`)
  // the stage narrows every frame: the divider stays put meanwhile, and is
  // placed once on release.
  const root = document.documentElement;
  const held = () => root.hasAttribute('data-rail-held');
  const gauge = document.createElement('i');
  gauge.className = 'ep-split-gauge pointer-events-none invisible absolute inset-x-0 top-0 h-0';
  gauge.setAttribute('aria-hidden', 'true');
  stage.append(gauge);
  const parts = Array.from(side.children);
  let lastWidth = 0;
  const sizes = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (entry.target !== gauge) {
        stage.style.setProperty(
          '--ep-h',
          String(side.getBoundingClientRect().height)
        );
      } else if (entry.contentRect.width !== lastWidth && !held()) {
        lastWidth = entry.contentRect.width;
        apply();
      }
    }
  });
  // On release the gauge is re-observed, so the divider is placed after the
  // next layout instead of forcing one in the release's pointerup.
  const released = new MutationObserver(() => {
    if (!held()) {
      sizes.unobserve(gauge);
      sizes.observe(gauge);
    }
  });
  released.observe(root, { attributeFilter: ['data-rail-held'] });

  function recipe(split: boolean) {
    for (const [el, attrs] of [
      [side, RECIPE.side],
      [script, RECIPE.script]
    ] as const) {
      for (const [name, value] of Object.entries(attrs)) {
        if (split) {
          el.setAttribute(A + name, value);
        } else {
          el.removeAttribute(A + name);
        }
      }
    }
    stage.toggleAttribute('data-split-on', split);
    for (const part of parts) {
      if (split) {
        sizes.observe(part);
      } else {
        sizes.unobserve(part);
      }
    }
    if (!split) {
      stage.style.removeProperty('--ep-h');
    }
  }

  function apply() {
    const turningOn = wide.matches && !on;
    if (wide.matches !== on) {
      on = wide.matches;
      recipe(on);
    }
    if (!on) {
      return;
    }
    const x = position();
    stage.style.setProperty('--ep-x', x.toFixed(1));
    // The first height can't wait for the observer: one frame of a stage
    // with no height would throw everything below it up the page and back.
    if (turningOn) {
      stage.style.setProperty('--ep-h', String(side.offsetHeight));
    }
    divider.setAttribute(
      'aria-valuenow',
      String(Math.round((x / width()) * 100))
    );
  }

  // Everything that moves the divider goes through here: only the divider is
  // flipped, from wherever its pixels are.
  const glide = (update: () => void) => {
    flip(
      [divider],
      () => {
        update();
        apply();
      },
      // On a narrow stage a stop can be at the very end of the range.
      { room: () => Math.min(...range().map((end) => Math.abs(end - position()))) }
    );
    saveChoice(chosen, share);
  };

  // Grabbing mid-glide: make the layout equal what is on screen, zero the
  // divider's transform without a transition, and carry on from there.
  // Caught between stops, none is chosen any more.
  function freeze() {
    const x =
      divider.getBoundingClientRect().left - stage.getBoundingClientRect().left;
    if (divider.getAnimations().length) {
      chosen = null;
    }
    divider.style.transition = 'none';
    for (const [name, value] of [
      ['--tx', 0],
      ['--ty', 0],
      ['--sx', 1],
      ['--sy', 1]
    ] as const) {
      divider.style.setProperty(name, String(value));
    }
    share = x / width();
    apply();
    void document.body.offsetHeight;
    divider.style.transition = '';
  }

  let drag: {
    pointer: number;
    x0: number;
    from: number;
    trail: Trail;
  } | null = null;

  divider.addEventListener(
    'pointerdown',
    (event) => {
      // One pointer drags: a second finger on the divider changes nothing.
      if (event.button || drag) {
        return;
      }
      divider.setPointerCapture(event.pointerId);
      freeze();
      divider.dataset.held = '';
      drag = {
        pointer: event.pointerId,
        x0: event.clientX,
        from: share * width(),
        trail: trail(event)
      };
    },
    { signal }
  );
  divider.addEventListener(
    'pointermove',
    (event) => {
      if (drag?.pointer !== event.pointerId) {
        return;
      }
      drag.trail.add(event);
      chosen = null;
      share = clamp(drag.from + event.clientX - drag.x0, ...range()) / width();
      apply();
    },
    { signal }
  );
  const release = (event: PointerEvent) => {
    if (drag?.pointer !== event.pointerId) {
      return;
    }
    const { x } = drag.trail.velocity(event.timeStamp);
    const at = share * width();
    const resting = coast(at, x);
    drag = null;
    delete divider.dataset.held;
    const all = stops();
    const stop = nearest(resting, all);
    // Held against the end of its range, the divider had stopped; and thrown
    // away from its stop, past the last one, it would leave that range.
    if (
      (stop - at) * x > 0 &&
      !range().some((end) => Math.abs(end - at) < 1)
    ) {
      fling(divider, { x, y: 0 });
    }
    glide(() => (chosen = KEYS[all.indexOf(stop)]));
  };
  divider.addEventListener('pointerup', release, { signal });
  divider.addEventListener('pointercancel', release, { signal });
  divider.addEventListener(
    'dblclick',
    () =>
      glide(
        () =>
          (chosen = position() / width() > STOPS.balanced ? 'read' : 'watch')
      ),
    { signal }
  );
  divider.addEventListener(
    'keydown',
    (event) => {
      // Alt+Arrow is the browser's Back and Forward; leave modified keys be.
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      const all = stops();
      const at = chosen
        ? KEYS.indexOf(chosen)
        : all.indexOf(nearest(position(), all));
      const to = {
        ArrowLeft: at - 1,
        ArrowRight: at + 1,
        Home: 0,
        End: all.length - 1
      }[event.key];
      if (to === undefined) {
        return;
      }
      event.preventDefault();
      glide(() => (chosen = KEYS[clamp(to, 0, KEYS.length - 1)]));
    },
    { signal }
  );
  apply();
  sizes.observe(gauge);
  signal.addEventListener('abort', () => {
    sizes.disconnect();
    released.disconnect();
    gauge.remove();
  });
}

// As soon as the page is there, not once it has loaded: the reader may have
// moved on by then.
init();
document.addEventListener('astro:after-swap', () => {
  // Back returns to a place on the split stage, before it has split. Splitting
  // moves what is under it, and the browser scrolls to follow: undone.
  const place = returnedTo();
  init();
  if (place && document.querySelector('[data-stage][data-split]')) {
    scrollTo({ top: place, behavior: 'instant' });
  }
});
