// The show's feed address, and changing it: for a show that moved to another
// podcast host. The new feed is read and shown before the show uses it.
import { useEffect, useRef, useState } from 'preact/hooks';

import { errorOf } from '../../lib/api-error';
import { episodesLeftBehind, type NewFeed, runsLeftBehind, sameTitle } from '../../lib/new-feed';
import type { FeedEpisode } from '../../server/feed';
import type { ShowSettings } from '../../server/model';
import { Field, inputClass, primaryButton, quietButton, Spinner } from './ui';

export type FeedAddressProps = {
  showId: string;
  title: string;
  draft: ShowSettings;
  episodes: FeedEpisode[];
  onFeed: (feed: NewFeed) => void;
};

type Step =
  | { at: 'rest' }
  | { at: 'typing'; error?: string }
  | { at: 'reading' }
  | { at: 'found'; feed: NewFeed; taking?: boolean; error?: string };

const names = new Intl.ListFormat('en-US');

const count = (n: number) => (n === 1 ? '1 episode' : `${n} episodes`);

export default function FeedAddress({ showId, title, draft, episodes, onFeed }: FeedAddressProps) {
  const [step, setStep] = useState<Step>({ at: 'rest' });
  const [typed, setTyped] = useState('');

  // Each step takes the place of the one that was pressed, so focus follows,
  // unless it has gone elsewhere: a feed can take a minute to read.
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const card = useRef<HTMLHeadingElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const arrived = useRef(false);
  useEffect(() => {
    if (!arrived.current) {
      arrived.current = true;
      return;
    }
    const { activeElement } = document;
    if (activeElement && activeElement !== document.body && !root.current?.contains(activeElement)) return;
    const target = { rest: change, typing: field, reading: null, found: card }[step.at];
    target?.current?.focus();
  }, [step.at]);

  async function ask(method: 'POST' | 'PUT', url: string): Promise<{ feed: NewFeed } | { error: string }> {
    const response = await fetch(`/api/shows/${showId}/feed`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
      // A page that links to its feed takes a few reads of 15 seconds each.
      signal: AbortSignal.timeout(60_000)
    }).catch(() => null);
    const feed = response?.ok ? ((await response.json().catch(() => null)) as NewFeed | null) : null;
    return feed ? { feed } : { error: await errorOf(response?.ok ? null : response) };
  }

  async function look() {
    if (!typed.trim()) return setStep({ at: 'typing', error: 'Paste the new address.' });
    setStep({ at: 'reading' });
    const answer = await ask('POST', typed);
    if ('error' in answer) return setStep({ at: 'typing', error: answer.error });
    if (answer.feed.url === draft.rssFeed) {
      return setStep({ at: 'typing', error: 'That is the address your show already uses.' });
    }
    setStep({ at: 'found', ...answer });
  }

  async function take(feed: NewFeed) {
    setStep({ at: 'found', feed, taking: true });
    const answer = await ask('PUT', feed.url);
    if ('error' in answer) return setStep({ at: 'found', feed, error: answer.error });
    onFeed(answer.feed);
    setTyped('');
    setStep({ at: 'rest' });
  }

  if (step.at === 'rest') {
    return (
      <div ref={root} class="space-y-2">
        <p class="text-[15px] font-medium text-soft">Podcast feed</p>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <p class="min-w-0 flex-1 basis-64 font-mono text-[13px] break-all text-soft">{draft.rssFeed}</p>
          <button ref={change} type="button" class={quietButton} onClick={() => setStep({ at: 'typing' })}>
            Change<span class="sr-only"> feed address</span>
          </button>
        </div>
        <p class="text-[14px] text-muted">Your episodes come from here. Change it if you move to another podcast host.</p>
      </div>
    );
  }

  if (step.at === 'found') {
    const { feed } = step;
    const other = !sameTitle(feed.title, title);
    const left = episodesLeftBehind(draft, episodes, feed.episodes);
    const runs = runsLeftBehind(draft.people, episodes, feed.episodes);
    const unknown = episodes.length === 0;
    const fewer = episodes.length - feed.episodes.length;
    return (
      <div ref={root} class="space-y-4 rounded-2xl bg-panel p-5 ring-1 ring-hair-strong">
        <div class="flex items-center gap-4">
          {feed.artwork && <img src={feed.artwork} alt="" class="size-16 shrink-0 rounded-xl bg-raised object-contain" />}
          <div class="min-w-0">
            <h3 ref={card} tabIndex={-1} class="display text-xl break-words outline-none">
              {feed.title}
            </h3>
            <p class="text-[14px] text-muted">{count(feed.episodes.length)}</p>
            <p class="font-mono text-[13px] break-all text-muted">{feed.url}</p>
          </div>
        </div>
        {(other || unknown || left > 0 || runs.length > 0 || fewer > 0) && (
          <ul class="max-w-prose space-y-2 text-[15px] text-ink">
            {other && <li>This feed has a different name. Your show is called {title}. Check that it’s the right one.</li>}
            {fewer > 0 && <li>It has {count(fewer)} fewer than your current feed. Your site shows only what the feed has.</li>}
            {unknown && (
              <li>
                Your current feed’s episodes didn’t load, so we can’t tell whether this one is missing any. Check that it has as
                many as you expect. Your site shows only what the feed has.
              </li>
            )}
            {left > 0 && (
              <li>
                You chose people, sponsors or collections for {count(left)} that this feed doesn’t have, or lists under a new ID. You’ll need
                to choose them again.
              </li>
            )}
            {runs.length > 0 && (
              <li>
                The run of episodes hosted by {names.format(runs.map((person) => person.name || 'Unnamed'))} starts or ends on
                one that this feed doesn’t have, or lists under a new ID. Until you set it again under People, it covers no
                episodes.
              </li>
            )}
          </ul>
        )}
        <p class="max-w-prose text-[14px] text-muted">Listeners see no change until you publish.</p>
        <div class="flex flex-wrap gap-3">
          <button type="button" class={primaryButton} disabled={step.taking} onClick={() => void take(feed)}>
            {step.taking && <Spinner />} Use this feed
          </button>
          <button type="button" class={quietButton} disabled={step.taking} onClick={() => setStep({ at: 'typing' })}>
            Back
          </button>
        </div>
        {step.error && (
          <p class="text-[14px] text-iris" role="alert">
            {step.error}
          </p>
        )}
      </div>
    );
  }

  const reading = step.at === 'reading';
  return (
    <div ref={root}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!reading) void look();
        }}
      >
        <Field
          label="New feed address"
          hint="Your new podcast host shows it in your show’s settings."
          error={step.at === 'typing' ? step.error : null}
        >
          {(control) => (
            <input
              ref={field}
              id={control.id}
              type="url"
              autocomplete="off"
              aria-describedby={control.describedBy}
              aria-invalid={control.invalid}
              readOnly={reading}
              value={typed}
              onInput={(event) => setTyped(event.currentTarget.value)}
              class={inputClass}
            />
          )}
        </Field>
        <div class="mt-3 flex flex-wrap gap-3">
          <button type="submit" class={primaryButton} disabled={reading}>
            {reading && <Spinner />} {reading ? 'Reading the feed…' : 'Check feed'}
          </button>
          <button type="button" class={quietButton} disabled={reading} onClick={() => setStep({ at: 'rest' })}>
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
