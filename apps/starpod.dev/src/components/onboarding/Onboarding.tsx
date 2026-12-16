// /app/new: paste a feed, see your show come back, pick an address, go.
import { useEffect, useRef, useState } from 'preact/hooks';

import { slugProblem } from '../../lib/slug';
import { CheckIcon, inputClass, primaryButton, Spinner, textButton } from '../settings/ui';

type Found = {
  url: string;
  title: string;
  artwork: string | null;
  author: string | null;
  episodes: number;
  hosts: string[];
  apple: boolean;
  slug: string;
};

type Step =
  | { kind: 'paste'; error?: string }
  | { kind: 'reading' }
  | { kind: 'found'; feed: Found; creating: boolean; error?: string };

type SlugCheck =
  | { state: 'checking' }
  | { state: 'available' }
  | { state: 'taken'; reason: string }
  | { state: 'failed' };

const list = (names: string[]) =>
  names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

const errorOf = async (response: Response) =>
  ((await response.json().catch(() => ({}))) as { error?: string }).error ??
  'Something went wrong on our side. Try again.';

export default function Onboarding({ sitesDomain }: { sitesDomain: string }) {
  const [step, setStep] = useState<Step>({ kind: 'paste' });
  const [feedUrl, setFeedUrl] = useState('');

  async function read(event: SubmitEvent) {
    event.preventDefault();
    // Read from the form, not state: what was typed before the page hydrated counts too.
    const typed = String(new FormData(event.currentTarget as HTMLFormElement).get('feed') ?? '');
    setFeedUrl(typed);
    if (!typed.trim()) {
      setStep({ kind: 'paste', error: 'Paste your feed’s address first.' });
      return;
    }
    setStep({ kind: 'reading' });
    const response = await fetch('/api/feed', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url: typed })
    }).catch(() => null);
    if (!response) {
      setStep({ kind: 'paste', error: 'We could not reach Starpod. Check your connection and try again.' });
      return;
    }
    if (!response.ok) {
      setStep({ kind: 'paste', error: await errorOf(response) });
      return;
    }
    // The body can still fail to arrive after good headers; let them try again.
    const feed = (await response.json().catch(() => null)) as Found | null;
    if (!feed) {
      setStep({ kind: 'paste', error: 'We could not reach Starpod. Check your connection and try again.' });
      return;
    }
    setStep({ kind: 'found', feed, creating: false });
  }

  return (
    <div class="mx-auto w-full max-w-xl pt-10 pb-24 md:pt-20">
      {step.kind === 'found' ? (
        <Confirm
          feed={step.feed}
          sitesDomain={sitesDomain}
          creating={step.creating}
          error={step.error}
          onBack={() => setStep({ kind: 'paste' })}
          onCreate={async (slug) => {
            setStep({ ...step, creating: true, error: undefined });
            const response = await fetch('/api/shows', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ url: step.feed.url, slug })
            }).catch(() => null);
            if (response?.ok) {
              location.assign(`/app/${slug}`);
              return;
            }
            setStep({
              ...step,
              creating: false,
              error: response ? await errorOf(response) : 'We could not reach Starpod. Try again.'
            });
          }}
        />
      ) : (
        <form onSubmit={read} class="space-y-6" noValidate>
          <div class="space-y-3">
            <label for="feed" class="display block text-4xl md:text-5xl">
              Paste your podcast’s RSS feed
            </label>
            <p class="text-lede text-soft">
              Starpod builds your site from it. Nothing changes at your podcast host.
            </p>
          </div>
          <input
            id="feed"
            name="feed"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellcheck={false}
            autoFocus
            defaultValue={feedUrl}
            disabled={step.kind === 'reading'}
            aria-invalid={Boolean(step.kind === 'paste' && step.error)}
            aria-describedby="feed-note"
            placeholder="https://feeds.yourhost.com/your-show.xml"
            class={`${inputClass} px-4 py-3.5 font-mono text-[15px]`}
          />
          <p id="feed-note" class="min-h-5 text-[15px]" aria-live="polite">
            {step.kind === 'paste' && step.error ? (
              <span class="text-iris">{step.error}</span>
            ) : (
              <span class="text-muted">
                Your host shows it in your show’s settings, often labelled “RSS feed”.
              </span>
            )}
          </p>
          <button type="submit" class={`${primaryButton} w-full py-3`} disabled={step.kind === 'reading'}>
            {step.kind === 'reading' ? (
              <>
                <Spinner /> Reading your feed…
              </>
            ) : (
              'Find my show'
            )}
          </button>
        </form>
      )}
    </div>
  );
}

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
        setCheck({ state: 'failed' });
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
          <h1 class="display text-4xl md:text-5xl">{feed.title}</h1>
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
              We could not check this address.{' '}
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
          Not your show? Use a different feed
        </button>
      </div>
    </form>
  );
}
