/**
 * Renders a framed site at desktop size (a phone's on narrow screens) and
 * scales it to its `.demo-viewport`, as the frame resizes.
 */
export function fitDemo(demo: HTMLElement) {
  const fit = () => {
    const width = demo.clientWidth;
    const [w, h] = width < 640 ? [390, 760] : [1440, 900];
    demo.style.setProperty('--demo-w', String(w));
    demo.style.setProperty('--demo-h', String(h));
    demo.style.setProperty('--demo-scale', String(width / w));
  };
  new ResizeObserver(fit).observe(demo);
}
