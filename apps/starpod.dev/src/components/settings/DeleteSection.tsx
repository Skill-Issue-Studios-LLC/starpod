// Deleting the show, at the end of its settings: said plainly, then confirmed
// by typing the show's address.
import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { CONTACT } from '../../lib/product';
import type { Plan } from '../../server/model';
import { Button, inputClass, quietButton, Section } from './ui';

export default function DeleteSection(props: { showId: string; slug: string; plan: Plan['state'] }) {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inputId = useId();
  const form = useRef<HTMLFormElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const ask = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    // Keep it takes the question with it, so focus goes back to what asked.
    if (!confirming) {
      if (asked.current) ask.current?.focus();
      return;
    }
    asked.current = true;
    input.current?.focus({ preventScroll: true });
    form.current?.scrollIntoView({ block: 'nearest' });
  }, [confirming]);
  const matches = typed.trim() === props.slug;

  // The plans markDeleted refuses: a subscription that pays for the show, or can resume.
  if (props.plan !== 'trial' && props.plan !== 'canceled') {
    return (
      <Section id="delete" title="Delete this show" lede="Cancel Standard first.">
        <p class="max-w-prose text-[15px] text-soft">
          {props.plan === 'paused' && 'Your subscription is paused, so it could start again. '}
          Cancel the subscription in the{' '}
          <a class="text-aqua underline underline-offset-4 hover:text-ink" href={`/api/shows/${props.showId}/billing`}>
            billing portal
          </a>
          {props.plan === 'paused'
            ? `, or write to ${CONTACT}. Once it has ended, you can delete the show here.`
            : '. Your site stays up until the end of the time you’ve paid for. After that, you can delete the show here.'}
        </p>
      </Section>
    );
  }

  const remove = async (event: Event) => {
    event.preventDefault();
    if (!matches || busy) return;
    setBusy(true);
    setProblem(null);
    const response = await fetch(`/api/shows/${encodeURIComponent(props.showId)}`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: typed.trim() }),
      // The server waits up to 10 seconds for each of the show’s two locks before the rest of its work.
      signal: AbortSignal.timeout(60_000)
    }).catch(() => null);
    // A 404 may mean that someone else has the show by now, so it goes back to the list without saying it was deleted.
    if (response?.ok || response?.status === 404) {
      location.assign(response.ok ? '/app?deleted' : '/app');
      return;
    }
    if (!response) {
      // Marking the show deleted is the first thing the server does, so it may have.
      setProblem('We didn’t hear back, so the show may be deleted already. Reload the page to check.');
      setBusy(false);
      return;
    }
    const body = (await response.json().catch(() => null)) as { error?: string } | null;
    setProblem(body?.error ?? 'The show could not be deleted. Try again in a moment.');
    setBusy(false);
  };

  return (
    <Section
      id="delete"
      title="Delete this show"
      lede="This deletes its site and previews, its settings, and the photos and logos you uploaded. It can’t be undone, and its address stays taken for at least a day. Your podcast, its feed and any domain you own stay yours."
    >
      {confirming ? (
        // The margin clears the publish bar, which floats over the end of the page.
        <form ref={form} class="scroll-mb-32 space-y-4 rounded-2xl bg-panel p-5 ring-1 ring-iris/40" onSubmit={remove}>
          <label for={inputId} class="block text-[15px] text-soft">
            Type <strong class="font-mono text-ink">{props.slug}</strong> to delete this show for good.
          </label>
          <input
            ref={input}
            id={inputId}
            type="text"
            autocomplete="off"
            autocapitalize="none"
            spellcheck={false}
            value={typed}
            readOnly={busy}
            onInput={(event) => setTyped(event.currentTarget.value)}
            class={`${inputClass} font-mono`}
          />
          <div class="flex flex-wrap gap-3">
            <Button
              type="submit"
              off={!matches || busy}
              class="rounded-full bg-iris px-4 py-2 text-[15px] font-semibold text-deep transition hover:bg-ink off:cursor-not-allowed off:opacity-45 off:hover:bg-iris"
            >
              {busy ? 'Deleting…' : 'Delete for good'}
            </Button>
            <Button
              class={quietButton}
              off={busy}
              onClick={() => {
                setConfirming(false);
                setTyped('');
                setProblem(null);
              }}
            >
              Keep it
            </Button>
          </div>
          {problem && (
            <p class="text-[14px] text-iris" role="alert">
              {problem}
            </p>
          )}
        </form>
      ) : (
        <button ref={ask} type="button" class={quietButton} onClick={() => setConfirming(true)}>
          Delete this show…
        </button>
      )}
    </Section>
  );
}
