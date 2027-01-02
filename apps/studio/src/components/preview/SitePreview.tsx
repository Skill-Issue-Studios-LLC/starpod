// A Starpod site in miniature: the show's own words and artwork, in the
// colors it would wear. Every color here comes from the theme's tokens
// (../../server/site/theme.ts), the same ones the built site is given, so
// nothing is hand-picked and a second look would be a second entry there.
//
// It is deliberately a drawing, not the site: no player, no transcript, no
// search. What the real site adds is said in words beside it (ShowPreview).
import { useState } from 'preact/hooks';

import type { Peek } from '../../server/feed';
import type { Theme } from '../../server/model';
import { schemes } from '../../server/site/theme';

/** The newest episode's date, as a listener would read it. */
const published = (at: number) =>
  at ? new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';

export default function SitePreview({
  show,
  theme,
  scheme
}: {
  show: Peek;
  theme: Theme;
  /** Which of the look's two schemes to draw, with `system` already resolved. */
  scheme: 'light' | 'dark';
}) {
  const { 'color-scheme': colorScheme, ...vars } = schemes[scheme](theme.accent);
  const [latest] = show.episodes;

  return (
    <div
      data-site-preview
      style={{ ...vars, colorScheme, background: 'var(--ground)', color: 'var(--text)' }}
      class="h-full overflow-hidden font-sans @container"
    >
      <header
        class="flex items-center justify-between gap-3 px-5 py-3.5"
        style={{ borderBottom: '1px solid var(--line)', background: 'var(--surface)' }}
      >
        <span class="truncate text-[15px] font-semibold" style={{ color: 'var(--ink)' }}>
          {show.title}
        </span>
        <span class="hidden gap-4 text-[13px] @sm:flex" style={{ color: 'var(--muted)' }}>
          <span>Episodes</span>
          <span>People</span>
          <span style={{ color: 'var(--accent-ink)' }}>Follow</span>
        </span>
      </header>

      <div class="space-y-6 p-5">
        <div class="flex flex-col gap-5 @sm:flex-row">
          <Artwork show={show} />
          <div class="min-w-0 space-y-2">
            <h3 class="text-[22px] leading-tight font-semibold text-balance" style={{ color: 'var(--ink)' }}>
              {show.title}
            </h3>
            {show.author && (
              <p class="text-[13px]" style={{ color: 'var(--muted)' }}>
                {show.author}
              </p>
            )}
            <p class="line-clamp-3 text-[14px] leading-relaxed">{show.description}</p>
            {latest && (
              // The player, as the real site draws it: an ink button, and the
              // accent in the line it fills.
              <p class="flex items-center gap-3 pt-1">
                <span
                  class="grid size-9 shrink-0 place-items-center rounded-full"
                  style={{ background: 'var(--ink)', color: 'var(--on-ink)' }}
                >
                  <svg viewBox="0 0 10 12" class="h-3 w-2.5" aria-hidden="true" fill="currentColor">
                    <path d="M0 0.5 9.5 6 0 11.5Z" />
                  </svg>
                </span>
                <span class="h-1.5 flex-1 rounded-full" style={{ background: 'var(--line)' }}>
                  <span class="block h-full w-2/5 rounded-full" style={{ background: 'var(--accent)' }} />
                </span>
              </p>
            )}
          </div>
        </div>

        {show.episodes.length > 0 && (
          <div class="space-y-2">
            <p class="text-[12px] font-semibold tracking-wide uppercase" style={{ color: 'var(--muted)' }}>
              Episodes
            </p>
            <ul class="space-y-1.5">
              {show.episodes.map((episode, index) => (
                <li
                  key={`${episode.title}-${index}`}
                  class="flex items-baseline gap-3 rounded-lg px-3 py-2"
                  style={{ background: index === 0 ? 'var(--accent-soft)' : 'var(--raised)' }}
                >
                  <span class="shrink-0 font-mono text-[12px] tabular-nums" style={{ color: 'var(--accent-ink)' }}>
                    {episode.number ? `#${episode.number}` : '—'}
                  </span>
                  <span class="min-w-0 flex-1 truncate text-[14px]" style={{ color: 'var(--ink)' }}>
                    {episode.title}
                  </span>
                  <span class="hidden shrink-0 text-[12px] @sm:block" style={{ color: 'var(--muted)' }}>
                    {published(episode.published)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The show's own artwork, straight from its host: no proxy of ours, and no
 * referrer, so nothing says which Starpod page a visitor is on. A host that
 * will not serve it leaves the show's initial in its place.
 */
function Artwork({ show }: { show: Peek }) {
  const [failed, setFailed] = useState(false);
  return (
    <div
      class="grid size-24 shrink-0 place-items-center overflow-hidden rounded-xl text-3xl font-semibold"
      style={{ background: 'var(--raised)', color: 'var(--muted)' }}
    >
      {show.artwork && !failed ? (
        <img
          src={show.artwork}
          alt=""
          width={96}
          height={96}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          class="size-full object-cover"
          onError={() => setFailed(true)}
        />
      ) : (
        show.title.slice(0, 1)
      )}
    </div>
  );
}
