// The last click wins, even while a page is still arriving. A view
// transition covers the page with its own overlay, so the browser aims every
// click made while it plays at <html>. Such a click ends the curtain there
// and is made again on what was under it, once the page's scripts are there
// to hear it. The player and its picture persist
// outside the curtain, so a flight carries on. (Keys go to the focused
// element, overlay or not.)
let playing: ViewTransition | null = null;
/** The page transition under way, if one is. */
export const pageTransition = () => playing;
/** The page coming in has run its scripts. */
let loaded: Promise<void> = Promise.resolve();
/** The click to be made again; a newer one, or another page, takes its place. */
let waiting: object | null = null;
let pressed: { x: number; y: number } | null = null;

document.addEventListener('astro:before-swap', ({ viewTransition }) => {
  playing = viewTransition;
  waiting = null;
  loaded = new Promise((resolve) =>
    document.addEventListener(
      'astro:page-load',
      // (After the listeners that set the page up.)
      () => setTimeout(resolve),
      { once: true }
    )
  );
  const done = () => {
    if (playing === viewTransition) {
      playing = null;
    }
  };
  viewTransition.finished.then(done, done);
});

window.addEventListener(
  'pointerdown',
  ({ clientX: x, clientY: y }) => {
    pressed = { x, y };
  },
  { capture: true }
);

window.addEventListener(
  'click',
  (event) => {
    if (event.isTrusted) {
      waiting = null;
    }
    if (!playing || event.target !== document.documentElement) {
      return;
    }
    event.stopImmediatePropagation();
    // The second half of a double click was meant for the page before.
    if (event.detail > 1) {
      return;
    }
    // Nor is a drag a click, though both its ends were on the overlay.
    if (
      pressed &&
      Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 10
    ) {
      return;
    }
    const click = (waiting = {});
    const follow = () => {
      if (waiting !== click) {
        return;
      }
      waiting = null;
      const target = document.elementFromPoint(event.clientX, event.clientY);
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
    };
    const ready = loaded;
    const settled = () => ready.then(follow);
    playing.finished.then(settled, settled);
    playing.skipTransition();
  },
  { capture: true }
);
