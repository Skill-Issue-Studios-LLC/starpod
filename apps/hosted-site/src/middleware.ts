import { defineMiddleware } from 'astro:middleware';

import site from '../starpod.json';

const dashboard = import.meta.env.PUBLIC_DASHBOARD_ORIGIN ?? 'https://starpod.dev';

// Inside the dashboard's preview iframe only: take theme CSS from the
// dashboard and apply it over the site's own, so a colour change shows
// before it is published. Re-applied after each client-side navigation.
const bridge = `(() => {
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
    if (event.origin !== origin || event.data?.type !== 'starpod:theme' || typeof event.data.css !== 'string') return;
    css = event.data.css;
    apply();
  });
  document.addEventListener('astro:after-swap', apply);
  parent.postMessage({ type: 'starpod:ready' }, origin);
})();`;

const head =
  (site.indexable ? '' : '<meta name="robots" content="noindex">') + `<script>${bridge}</script>`;

// Starpod has no hook for head tags, so they are added to every HTML page
// on its way out (at build time for prerendered pages).
export const onRequest = defineMiddleware(async (_context, next) => {
  const response = await next();
  if (!response.headers.get('content-type')?.includes('text/html')) {
    return response;
  }
  const html = (await response.text()).replace('</head>', `${head}</head>`);
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  return new Response(html, { status: response.status, headers });
});
