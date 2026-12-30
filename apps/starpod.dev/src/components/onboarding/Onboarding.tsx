// /app/new: name your show, see it come back, pick an address, go.
import { useEffect, useRef, useState } from 'preact/hooks';

import { errorOf } from '../../lib/api-error';
import { deadListing } from '../../lib/dead-listing';
import { themeFromParams } from '../../lib/looks';
import { slugProblem } from '../../lib/slug';
import type { Theme } from '../../server/model';
import type { Match } from '../../server/find-show';
import { CheckIcon, inputClass, primaryButton, Spinner, textButton } from '../settings/ui';

type Found = {
  url: string;
  appleId?: string;
  title: string;
  artwork: string | null;
  author: string | null;
  episodes: number;
  hosts: string[];
  slug: string;
};

type Step =
  | { kind: 'ask'; error?: string }
  | { kind: 'looking'; picked?: Match }
  | { kind: 'found'; feed: Found; creating: boolean; error?: string };

/** What /api/feed answers: the show's feed, or shows to pick from. */
type Answer = { feed: Found } | { matches: Match[] };

type SlugCheck =
  | { state: 'checking' }
  | { state: 'available' }
  | { state: 'taken'; reason: string }
  | { state: 'failed'; message: string };

const list = (names: string[]) =>
  names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

export default function Onboarding({ sitesDomain }: { sitesDomain: string }) {
  const [step, setStep] = useState<Step>({ kind: 'ask' });
  // What /preview sent along, when somebody came from there: the show they
  // looked at and the colors they picked. Read once the island is in a
  // browser, since the server renders it too and has no address bar.
  const [carried, setCarried] = useState<{ theme?: Theme }>({});
  const [typed, setTyped] = useState('');
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const show = params.get('show')?.trim();
    if (!show) return;
    setCarried({ theme: themeFromParams(params) });
    setTyped(show);
  }, []);
  // Kept while one is read, so a feed that fails or the wrong show leads back to them.
  const [matches, setMatches] = useState<Match[]>([]);
  const looking = step.kind === 'looking';
  const picked = step.kind === 'looking' ? step.picked : undefined;

  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLHeadingElement>(null);
  // An answer moves focus to where the next step is: the field, whose note
  // says what went wrong, or the shows to pick from.
  useEffect(() => {
    if (step.kind === 'ask') field.current?.focus();
  }, [step]);
  useEffect(() => {
    if (matches.length) results.current?.focus();
  }, [matches]);

  async function find(show: string, picked?: Match) {
    if (looking) return;
    if (!show.trim()) {
      setStep({ kind: 'ask', error: 'Type your show’s name, or paste a link to it.' });
      return;
    }
    setStep({ kind: 'looking', picked });
    if (!picked) setMatches([]);
    const response = await fetch('/api/feed', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ show, appleId: picked?.appleId })
    }).catch(() => null);
    // The body can still fail to arrive after good headers; let them try again.
    const answer = response?.ok ? ((await response.json().catch(() => null)) as Answer | null) : null;
    if (!answer) {
      const reason = await errorOf(response?.ok ? null : response);
      const refused = picked && response?.status === 422;
      setStep({ kind: 'ask', error: refused ? deadListing(picked.title, reason) : reason });
    } else if ('matches' in answer) {
      setStep({ kind: 'ask' });
      setMatches(answer.matches);
    } else {
      setStep({ kind: 'found', feed: answer.feed, creating: false });
    }
  }

  if (step.kind === 'found') {
    return (
      <div class={page}>
        <Confirm
          feed={step.feed}
          sitesDomain={sitesDomain}
          creating={step.creating}
          error={step.error}
          onBack={() => setStep({ kind: 'ask' })}
          onCreate={async (slug) => {
            setStep({ ...step, creating: true, error: undefined });
            const response = await fetch('/api/shows', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ url: step.feed.url, appleId: step.feed.appleId, slug, theme: carried.theme })
            }).catch(() => null);
            if (response?.ok) {
              location.assign(`/app/${slug}`);
              return;
            }
            setStep({
              ...step,
              creating: false,
              error: await errorOf(response)
            });
          }}
        />
      </div>
    );
  }

  const error = step.kind === 'ask' ? step.error : undefined;
  return (
    <div class={page}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          // Read from the form, not state: what was typed before the page hydrated counts too.
          const show = String(new FormData(event.currentTarget).get('show') ?? '');
          setTyped(show);
          void find(show);
        }}
        class="space-y-6"
        noValidate
      >
        <div class="space-y-3">
          {/* The page's heading is what it asks for, so it is both. */}
          <h1 class="display text-4xl md:text-5xl">
            <label for="show">Your show’s name or link</label>
          </h1>
          <p class="text-lede text-soft">
            Starpod builds your site from the feed you already publish. Nothing changes at your podcast host.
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
          autoFocus
          defaultValue={typed}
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
        <button type="submit" class={`${primaryButton} w-full py-3`} disabled={looking}>
          {looking && !picked ? (
            <>
              <Spinner /> Looking for your show…
            </>
          ) : (
            'Find my show'
          )}
        </button>
      </form>
      {matches.length > 0 && (
        <section aria-labelledby="matches" class="mt-12 space-y-4">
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
                    {match.artwork && <img src={match.artwork} alt="" width={56} height={56} class="size-full object-cover" />}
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
    </div>
  );
}

const page = 'mx-auto w-full max-w-xl pt-10 pb-24 md:pt-20';

function Confirm(props: {
  feed: Found;
  sitesDomain: string;
  creating: boolean;
  error?: string;
  onBack: () => void;
  onCreate: (slug: string) => void;
}) {
  const { feed } = props;
  const [slug, setSlug] = useState(feed.slug);
  // The suggestion was free when the feed was read.
  const [check, setCheck] = useState<SlugCheck>({ state: 'available' });
  const first = useRef(true);
  // Bumped by "Check again" after a check that could not finish.
  const [attempt, setAttempt] = useState(0);
  const [artworkFailed, setArtworkFailed] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const local = slugProblem(slug);
    if (local) {
      setCheck({ state: 'taken', reason: local });
      return;
    }
    setCheck({ state: 'checking' });
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const response = await fetch(`/api/slugs/${slug}`, { signal: controller.signal }).catch(() => null);
      const result = response?.ok
        ? ((await response.json().catch(() => null)) as { available: boolean; reason?: string } | null)
        : null;
      if (controller.signal.aborted) return;
      if (!result) {
        const message = await errorOf(response?.ok ? null : response);
        if (!controller.signal.aborted) setCheck({ state: 'failed', message });
        return;
      }
      setCheck(result.available ? { state: 'available' } : { state: 'taken', reason: result.reason ?? 'Taken.' });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [slug, attempt]);

  const facts = [
    `${feed.episodes} ${feed.episodes === 1 ? 'episode' : 'episodes'}`,
    feed.hosts.length ? `Hosted by ${list(feed.hosts)}` : feed.author && `By ${feed.author}`
  ].filter(Boolean);

  return (
    <form
      class="space-y-10"
      onSubmit={(event) => {
        event.preventDefault();
        if (check.state === 'available') props.onCreate(slug);
      }}
    >
      <div class="found flex flex-col items-start gap-6 sm:flex-row sm:items-end">
        {feed.artwork && !artworkFailed ? (
          <img
            src={feed.artwork}
            alt=""
            width={176}
            height={176}
            onError={() => setArtworkFailed(true)}
            class="found-art size-36 shrink-0 rounded-2xl bg-panel object-contain shadow-[0_0_0_1px_var(--color-hair-strong),0_30px_80px_-20px_oklch(45%_0.2_292/0.6)] sm:size-44"
          />
        ) : (
          <div class="found-art grid size-36 shrink-0 place-items-center rounded-2xl bg-panel font-display text-5xl text-soft ring-1 ring-hair-strong sm:size-44">
            {feed.title.slice(0, 1)}
          </div>
        )}
        <div class="space-y-2">
          <p class="flex items-center gap-1.5 text-[15px] text-aqua">
            <CheckIcon /> Found your show
          </p>
          <h1 ref={heading} tabIndex={-1} class="display text-4xl outline-none md:text-5xl">{feed.title}</h1>
          <p class="text-lede text-soft">{facts.join(' · ')}</p>
        </div>
      </div>

      <div class="space-y-2">
        <label for="slug" class="text-[15px] font-medium text-soft">
          Your site’s address
        </label>
        <div class="flex items-center rounded-xl bg-panel ring-1 ring-hair-strong transition focus-within:ring-2 focus-within:ring-aqua">
          <input
            id="slug"
            value={slug}
            onInput={(event) => setSlug(event.currentTarget.value.toLowerCase().replace(/\s+/g, '-'))}
            autoComplete="off"
            spellcheck={false}
            maxLength={40}
            aria-describedby="slug-status"
            aria-invalid={check.state === 'taken'}
            class="min-w-0 flex-1 bg-transparent py-3 pl-4 font-mono text-[15px] text-ink outline-none"
          />
          <span class="pr-4 font-mono text-[15px] text-muted">.{props.sitesDomain}</span>
        </div>
        <p id="slug-status" class="min-h-5 text-[14px]" aria-live="polite">
          {check.state === 'checking' && <span class="text-muted">Checking…</span>}
          {check.state === 'available' && (
            <span class="inline-flex items-center gap-1 text-aqua">
              <CheckIcon /> Available. You can connect your own domain later.
            </span>
          )}
          {check.state === 'taken' && <span class="text-iris">{check.reason}</span>}
          {check.state === 'failed' && (
            <span class="text-iris">
              {check.message}{' '}
              <button type="button" class={textButton} onClick={() => setAttempt((n) => n + 1)}>
                Check again
              </button>
            </span>
          )}
        </p>
      </div>

      <div class="space-y-4">
        {props.error && (
          <p class="text-[15px] text-iris" role="alert">
            {props.error}
          </p>
        )}
        <button
          type="submit"
          class={`${primaryButton} w-full py-3`}
          disabled={check.state !== 'available' || props.creating}
        >
          {props.creating ? (
            <>
              <Spinner /> Creating your site…
            </>
          ) : (
            'Create my site'
          )}
        </button>
        <button type="button" class={`${textButton} disabled:opacity-45`} disabled={props.creating} onClick={props.onBack}>
          Not your show? Look again
        </button>
      </div>
    </form>
  );
}
