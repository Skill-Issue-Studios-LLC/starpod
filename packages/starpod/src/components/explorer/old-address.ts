/**
 * A link to an episode from when episodes opened over the archive
 * (`/#open=<slug>`), followed from another page, goes straight to the
 * episode's page. The archive sends on what comes to it any other way
 * (explorer.ts), which here would be a second page change.
 */
import { parseOpen } from './query';

document.addEventListener('astro:before-preparation', (event) => {
  const archive = event.to;
  const slug = archive.pathname === '/' ? parseOpen(archive.hash) : '';
  // (A step through history has its address already.)
  if (!slug || event.navigationType === 'traverse') {
    return;
  }
  const load = event.loader;
  event.loader = async () => {
    event.to = new URL(`/${encodeURIComponent(slug)}`, archive);
    await load();
    // No such episode: the archive, as the link says.
    if (
      !event.defaultPrevented &&
      !event.signal.aborted &&
      !event.newDocument.querySelector('[data-stage][data-variant="page"]')
    ) {
      event.to = archive;
      await load();
    }
  };
});
