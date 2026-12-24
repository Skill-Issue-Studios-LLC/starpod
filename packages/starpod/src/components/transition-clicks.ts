// The last click wins, even while a page is still arriving. A view
// transition covers the page with its own overlay, so the browser aims every
// click made while it plays at <html>. Such a click ends the curtain there
// and is made again on what was under it, once the page's scripts are there
// to hear it. A click made after the curtain but before those scripts waits
// for them too. The player and its picture persist
// outside the curtain, so a flight carries on. (Keys go to the focused
// element, overlay or not.)
let playing: ViewTransition | null = null;
/** The page transition under way, if one is. */
export const pageTransition = () => playing;
/** The page coming in has run its scripts. */
let loaded: Promise<void> = Promise.resolve();
let arriving = false;
/** The click to be made again; a newer one, or another page, takes its place. */
let waiting: object | null = null;
let pressed: { x: number; y: number } | null = null;

document.addEventListener('astro:before-swap', ({ viewTransition }) => {
  playing = viewTransition;
  waiting = null;
  arriving = true;
  const page = (loaded = new Promise((resolve) =>
    document.addEventListener(
      'astro:page-load',
      // (After the listeners that set the page up.)
      () => setTimeout(resolve),
      { once: true }
    )
  ));
  void page.then(() => {
    if (loaded === page) {
      arriving = false;
    }
  });
  const done = () => {
    if (playing === viewTransition) {
      playing = null;
    }
  };
  viewTransition.finished.then(done, done);
});

const overlaid = (event: Event) =>
  playing !== null && event.target === document.documentElement;

/** Is this click on a control that only the page's own scripts, still on
 * their way, can answer? A link, a field and a hydrated island need no help. */
const unheard = ({ target, isTrusted }: Event) =>
  arriving &&
  isTrusted &&
  target instanceof Element &&
  target.closest('main') !== null &&
  !target.closest(
    'a[href], input, select, textarea, label, summary, [popovertarget], astro-island:not([ssr])'
  );

/** Make a click again on what is under it (or on `on`, while that is still
 * there), once the overlay has gone and the page can hear it. */
function follow(
  event: MouseEvent,
  curtain?: ViewTransition | null,
  on?: Element
) {
  const click = (waiting = {});
  void Promise.allSettled([loaded, curtain?.finished]).then(() => {
    if (waiting !== click) {
      return;
    }
    waiting = null;
    const target = on?.isConnected
      ? on
      : document.elementFromPoint(event.clientX, event.clientY);
    // What a press does and a click alone doesn't: give a field the focus.
    target
      ?.closest<HTMLElement>('input, select, textarea')
      ?.focus({ preventScroll: true });
    // WebKit drops a scripted click's modifier keys, so for a link they
    // are also said as a target.
    const link =
      event.metaKey || event.ctrlKey || event.shiftKey
        ? target?.closest('a[href]:not([target])')
        : null;
    link?.setAttribute('target', '_blank');
    target?.dispatchEvent(new PointerEvent('click', event));
    link?.removeAttribute('target');
  });
  curtain?.skipTransition();
}

/** Is a press let go here a click, and not the second half of a double click
 * (meant for the page before) or a drag? */
const clicks = ({ clientX, clientY, detail }: MouseEvent) =>
  detail <= 1 &&
  !(pressed && Math.hypot(clientX - pressed.x, clientY - pressed.y) > 10);

window.addEventListener(
  'pointerdown',
  ({ clientX: x, clientY: y }) => {
    pressed = { x, y };
  },
  { capture: true }
);

// A press on the overlay can be let go after it has gone. The two halves then
// have different targets, and the browser makes no click on what is there.
// Held until yet another page has come in, it was meant for neither.
// (Mouse events: after a touch they come together, and need no help.)
/** The page such a press was made on, by its `loaded`. */
let pressedOn: Promise<void> | null = null;
window.addEventListener(
  'mousedown',
  (event) => {
    pressedOn = overlaid(event) && event.button === 0 ? loaded : null;
  },
  { capture: true }
);
window.addEventListener(
  'mouseup',
  (event) => {
    const page = pressedOn;
    pressedOn = null;
    if (page && !playing && clicks(event)) {
      // (After the click some browsers then aim at <html>.)
      setTimeout(() => {
        if (page === loaded) {
          follow(event);
        }
      });
    }
  },
  { capture: true }
);

window.addEventListener(
  'click',
  (event) => {
    if (unheard(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      // (A double click is made once.)
      if (event.detail <= 1) {
        follow(event, null, event.target as Element);
      }
      return;
    }
    if (event.isTrusted) {
      waiting = null;
    }
    if (!overlaid(event)) {
      return;
    }
    event.stopImmediatePropagation();
    if (clicks(event)) {
      follow(event, playing);
    }
  },
  { capture: true }
);
