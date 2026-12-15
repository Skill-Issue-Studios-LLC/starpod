/**
 * The script for every page's head that lets the dashboard's preview
 * iframe restyle the site: inside that iframe only, it takes theme CSS
 * from `dashboard` and applies it over the site's own, so a colour change
 * shows before it is published. Starpod runs a head script once per visit,
 * so it re-applies the CSS itself after each client-side navigation.
 * Escape pressed inside the frame goes to the dashboard, which closes the
 * preview it opened over the settings. It says it's ready when it starts,
 * and again whenever the dashboard asks, which it does after each load of
 * the frame, so the dashboard knows the page now in the frame has a bridge.
 *
 * @param {string} dashboard
 * @returns {string}
 */
export function previewBridge(dashboard) {
  return `(() => {
  if (window.self === window.top) return;
  const origin = ${JSON.stringify(dashboard)};
  let css = null;
  const apply = () => {
    if (css === null) return;
    const style = document.getElementById('starpod-preview-theme') ?? document.createElement('style');
    style.id = 'starpod-preview-theme';
    style.textContent = css;
    document.head.append(style);
  };
  addEventListener('message', (event) => {
    if (event.origin !== origin) return;
    if (event.data?.type === 'starpod:hello') parent.postMessage({ type: 'starpod:ready' }, origin);
    if (event.data?.type !== 'starpod:theme' || typeof event.data.css !== 'string') return;
    css = event.data.css;
    apply();
  });
  document.addEventListener('astro:after-swap', apply);
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape') parent.postMessage({ type: 'starpod:escape' }, origin);
  });
  parent.postMessage({ type: 'starpod:ready' }, origin);
})();`;
}
