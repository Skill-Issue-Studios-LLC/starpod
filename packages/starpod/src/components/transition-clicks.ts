// The last click wins, even while a page is still arriving. A view
// transition covers the page with its own overlay, so the browser aims every
// click made while it plays at <html>. Such a click ends the curtain there
// and is made again on what was under it. The player and its picture persist
// outside the curtain, so a flight carries on. (Keys go to the focused
// element, overlay or not.)
let playing: ViewTransition | null = null;

document.addEventListener('astro:before-swap', ({ viewTransition }) => {
  playing = viewTransition;
  const done = () => {
    if (playing === viewTransition) {
      playing = null;
    }
  };
  viewTransition.finished.then(done, done);
});

window.addEventListener(
  'click',
  (event) => {
    if (!playing || event.target !== document.documentElement) {
      return;
    }
    event.stopImmediatePropagation();
    // The second half of a double click was meant for the page before.
    if (event.detail > 1) {
      return;
    }
    const follow = () => {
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
    playing.finished.then(follow, follow);
    playing.skipTransition();
  },
  { capture: true }
);
