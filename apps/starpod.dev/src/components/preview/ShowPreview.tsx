// /preview: type your show, see it as a Starpod site, change its colors.
// Nothing here signs anybody in or builds anything: the one request it makes
// is a read of the feed (GET /api/preview), under the visitor caps.
import { useEffect, useRef, useState } from 'preact/hooks';

import { errorOf } from '../../lib/api-error';
import { ACCENTS, DEFAULT_ACCENT, MODES, themeFromParams } from '../../lib/looks';
import { hue, type Theme } from '../../server/model';
import type { Peek } from '../../server/feed';
import type { Match } from '../../server/find-show';
import { schemes } from '../../server/site/theme';
import { Button, inputClass, primaryButton, Spinner, textButton } from '../settings/ui';
import SitePreview from './SitePreview';

/** What /api/preview answers: the show, or the shows of that name. */
type Answer = { show: Peek } | { matches: Match[] };

type State =
  | { kind: 'ask'; error?: string }
  | { kind: 'looking'; picked?: Match }
  | { kind: 'found'; show: Peek };

const LOOKUP_MS = 20_000;

/** What a Starpod site has that this drawing leaves out, in the order the tour shows them. */
const REAL_SITE_ADDS = [
  'the video stage, when your feed carries video',
  'a transcript that lights up line by line, where every line is a timestamp',
  'search across your whole back catalog',
  'a player that keeps playing while people browse',
  'a page for every host and guest',
  'your own domain, and new episodes appearing on their own'
];

const swatch = (h: number) => schemes.dark(h)['--accent'];

/** Which scheme the device is asking for, for a theme set to follow it. */
function useDeviceScheme(): 'light' | 'dark' {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    setDark(query.matches);
    const listen = () => setDark(query.matches);
    query.addEventListener('change', listen);
    return () => query.removeEventListener('change', listen);
  }, []);
  return dark ? 'dark' : 'light';
}

export default function ShowPreview() {
  const [state, setState] = useState<State>({ kind: 'ask' });
  const [matches, setMatches] = useState<Match[]>([]);
  const [theme, setTheme] = useState<Theme>({ accent: hue(DEFAULT_ACCENT), mode: 'system' });
  const [typed, setTyped] = useState('');

  const field = useRef<HTMLInputElement>(null);
  const result = useRef<HTMLHeadingElement>(null);
  const results = useRef<HTMLHeadingElement>(null);
  const looking = state.kind === 'looking';
  const picked = looking ? state.picked : undefined;
  const device = useDeviceScheme();
  const scheme = theme.mode === 'system' ? device : theme.mode;

  async function find(show: string, pick?: Match) {
    // One at a time: a second ask while one is in flight would spend another
    // lookup out of the visitor's allowance for nothing.
    if (looking) return;
    if (!show.trim()) {
      setState({ kind: 'ask', error: 'Type your show’s name, or paste a link to it.' });
      field.current?.focus();
      return;
    }
    setState({ kind: 'looking', picked: pick });
    if (!pick) setMatches([]);
    const query = new URLSearchParams({ show, ...(pick?.appleId && { appleId: pick.appleId }) });
    const response = await fetch(`/api/preview?${query}`, { signal: AbortSignal.timeout(LOOKUP_MS) }).catch(() => null);
    const answer = response?.ok ? ((await response.json().catch(() => null)) as Answer | null) : null;
    if (!answer) {
      setState({ kind: 'ask', error: await errorOf(response?.ok ? null : response) });
      field.current?.focus();
    } else if ('matches' in answer) {
      setState({ kind: 'ask' });
      setMatches(answer.matches);
    } else {
      setState({ kind: 'found', show: answer.show });
    }
  }

  // A link to a preview looks it up the same way, under the same caps.
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const show = params.get('show');
    setTheme(themeFromParams(params));
    if (show) {
      setTyped(show);
      void find(show);
    } else {
      field.current?.focus();
    }
  }, []);

  // The address carries the show and its colors, so the preview can be shared
  // or reloaded. A show in it is nobody's to index.
  useEffect(() => {
    const params = new URLSearchParams();
    if (state.kind === 'found') {
      params.set('show', state.show.url);
      params.set('accent', String(Math.round(theme.accent)));
      params.set('mode', theme.mode);
    }
    const search = params.toString();
    history.replaceState(null, '', search ? `?${search}` : location.pathname);
    document.querySelector('meta[name="robots"]')?.setAttribute('content', search ? 'noindex' : 'index,follow');
  }, [state.kind === 'found' ? state.show.url : '', theme.accent, theme.mode]);

  useEffect(() => {
    if (state.kind === 'found') result.current?.focus();
  }, [state.kind === 'found' ? state.show.url : '']);
  useEffect(() => {
    if (matches.length) results.current?.focus();
  }, [matches]);

  const error = state.kind === 'ask' ? state.error : undefined;
  const next =
    state.kind === 'found'
      ? `/sign-in?next=${encodeURIComponent(
          `/app/new?show=${encodeURIComponent(state.show.url)}&accent=${Math.round(theme.accent)}&mode=${theme.mode}`
        )}`
      : '/sign-in';

  return (
    <div class="mx-auto w-full max-w-5xl pt-10 pb-24">
      <form
        class="mx-auto max-w-xl space-y-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const show = String(new FormData(event.currentTarget).get('show') ?? '');
          setTyped(show);
          void find(show);
        }}
      >
        <div class="space-y-3">
          <h1 class="display text-4xl md:text-5xl">
            <label for="show">See your show as a Starpod site</label>
          </h1>
          <p class="text-lede text-soft">
            Type your show’s name or paste its link. We read the feed you already publish and show you what your site
            would look like. No account, no card, nothing changes at your podcast host.
          </p>
        </div>
        <input
          ref={field}
          id="show"
          name="show"
          type="text"
          enterKeyHint="search"
          autoComplete="off"
          autoCapitalize="none"
          spellcheck={false}
          value={typed}
          onInput={(event) => setTyped(event.currentTarget.value)}
          readOnly={looking}
          aria-invalid={Boolean(error)}
          aria-describedby="show-note"
          class={`${inputClass} px-4 py-3.5 text-[17px] read-only:text-muted`}
        />
        <p id="show-note" class="min-h-5 text-[15px] break-words" aria-live="polite">
          {error ? (
            <span class="text-iris">{error}</span>
          ) : (
            <span class="text-muted">An Apple Podcasts link, your website or your RSS feed works too.</span>
          )}
        </p>
        <Button type="submit" class={`${primaryButton} w-full py-3`} off={looking}>
          {looking && !picked ? (
            <>
              <Spinner /> Looking for your show…
            </>
          ) : (
            'Show me my site'
          )}
        </Button>
      </form>

      {matches.length > 0 && (
        <section aria-labelledby="matches" class="mx-auto mt-12 max-w-xl space-y-4">
          <h2 ref={results} id="matches" tabIndex={-1} class="display scroll-mt-6 text-2xl outline-none">
            {matches.length === 1 ? '1 show found. Is it yours?' : `${matches.length} shows found. Which is yours?`}
          </h2>
          <ul class="space-y-2">
            {matches.map((match) => (
              <li key={match.feedUrl}>
                <button
                  type="button"
                  aria-disabled={looking}
                  onClick={() => void find(match.feedUrl, match)}
                  class="flex w-full items-center gap-4 rounded-2xl bg-panel p-3 text-left ring-1 ring-hair-strong transition hover:bg-raised hover:ring-aqua aria-disabled:cursor-default aria-disabled:hover:bg-panel aria-disabled:hover:ring-hair-strong"
                >
                  <span class="size-14 shrink-0 overflow-hidden rounded-lg bg-raised">
                    {match.artwork && (
                      <img src={match.artwork} alt="" width={56} height={56} referrerPolicy="no-referrer" class="size-full object-cover" />
                    )}
                  </span>
                  <span class="min-w-0 flex-1">
                    <span class="block font-medium break-words text-ink">{match.title}</span>
                    {match.author && <span class="block text-[14px] break-words text-muted">{match.author}</span>}
                  </span>
                  {picked === match && (
                    <span class="flex shrink-0 text-aqua" role="status">
                      <Spinner />
                      <span class="sr-only">Reading its feed…</span>
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
          <p class="text-[15px] text-muted">
            Not here? Paste your RSS feed’s address above. Your podcast host shows it in your show’s settings.
          </p>
        </section>
      )}

      {state.kind === 'found' && (
        <section aria-labelledby="your-site" class="mt-14 space-y-6">
          <h2 ref={result} id="your-site" tabIndex={-1} class="display scroll-mt-6 text-3xl outline-none">
            {state.show.title}, on Starpod
          </h2>
          <div class="grid gap-8 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
            <div class="frame overflow-hidden">
              <div class="flex h-9 shrink-0 items-center gap-2 border-b border-hair bg-raised px-3">
                <span class="size-2 rounded-full bg-hair-strong" />
                <span class="size-2 rounded-full bg-hair-strong" />
                <span class="size-2 rounded-full bg-hair-strong" />
                <span class="mx-auto truncate rounded-md bg-night px-3 py-0.5 font-mono text-[12px] text-muted">
                  your-show.starpod.studio
                </span>
                <span class="w-8" />
              </div>
              <SitePreview show={state.show} theme={theme} scheme={scheme} />
            </div>

            <div class="space-y-8">
              <Colors theme={theme} onChange={setTheme} device={device} />
              <div class="space-y-3">
                <a href={next} class={`${primaryButton} w-full py-3`}>
                  Build this site for real
                </a>
                <p class="text-[14px] text-muted">
                  Sign in with an emailed link and we bring this show and these colors with you. Setting the site up and
                  previewing the real thing is free.
                </p>
              </div>
            </div>
          </div>

          <div class="max-w-prose space-y-3 border-t border-hair pt-6">
            <h3 class="text-[15px] font-semibold text-soft">This is a simplified preview</h3>
            <p class="text-[15px] text-muted">
              It draws your show’s title, artwork, description and{' '}
              {state.show.episodes.length === 1 ? 'its newest episode' : `its ${state.show.episodes.length} newest episodes`}{' '}
              in the colors above.{' '}
              {state.show.episodeCount > state.show.episodes.length &&
                `Your feed lists ${state.show.episodeCount} episodes in all; we read only the page shown.`}
            </p>
            <p class="text-[15px] text-muted">Your real site adds:</p>
            <ul class="list-disc space-y-1 pl-5 text-[15px] text-muted marker:text-faint">
              {REAL_SITE_ADDS.map((adds) => (
                <li key={adds}>{adds}</li>
              ))}
            </ul>
            <p class="text-[15px] text-muted">
              <a class={textButton} href="/#features">
                Take the tour of the real thing
              </a>
            </p>
          </div>
        </section>
      )}
    </div>
  );
}

/** The accent and the light-or-dark choice, exactly as the settings page offers them. */
function Colors({ theme, onChange, device }: { theme: Theme; onChange: (theme: Theme) => void; device: 'light' | 'dark' }) {
  return (
    <div class="space-y-6">
      <fieldset class="space-y-3">
        <legend class="text-[15px] font-medium text-soft">Accent color</legend>
        <div class="flex flex-wrap gap-3">
          {ACCENTS.map((accent) => (
            <label key={accent.name} class="inline-flex">
              {/* The swatch is the control itself, so arrow keys move between
                  colors and a pointer has the whole circle to aim at. */}
              <input
                type="radio"
                name="accent"
                value={accent.hue}
                checked={Math.round(theme.accent) === accent.hue}
                onChange={() => onChange({ ...theme, accent: hue(accent.hue) })}
                class="size-10 cursor-pointer appearance-none rounded-full ring-1 ring-hair-strong transition-transform hover:scale-105 checked:ring-2 checked:ring-ink checked:ring-offset-4 checked:ring-offset-deep motion-reduce:transition-none"
                style={{ background: swatch(accent.hue) }}
              />
              <span class="sr-only">{accent.name}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset class="space-y-2">
        <legend class="text-[15px] font-medium text-soft">Light or dark</legend>
        <div class="space-y-1.5">
          {MODES.map((option) => (
            <label
              key={option.value}
              class="flex cursor-pointer items-baseline gap-2.5 rounded-xl bg-panel px-3.5 py-2.5 ring-1 ring-hair-strong transition has-checked:ring-2 has-checked:ring-aqua"
            >
              <input
                type="radio"
                name="mode"
                value={option.value}
                checked={theme.mode === option.value}
                onChange={() => onChange({ ...theme, mode: option.value })}
                class="size-4 shrink-0 cursor-pointer appearance-none self-center rounded-full ring-1 ring-hair-strong transition checked:bg-aqua checked:ring-2 checked:ring-aqua"
              />
              <span class="text-[15px] text-ink">{option.label}</span>
              {option.value === 'system' && <span class="text-[13px] text-muted">yours is {device} right now</span>}
            </label>
          ))}
        </div>
      </fieldset>

      <p class="text-[14px] text-muted">
        Signing in adds the colors found in your artwork and a slider for any hue in between.
      </p>
    </div>
  );
}
