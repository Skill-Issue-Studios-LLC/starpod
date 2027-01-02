// Where messages from the site's contact form go: the owner's email, or a
// webhook. Not part of the draft: Studio passes the messages on, so a change
// applies at once, with nothing to publish.
import { useRef, useState } from 'preact/hooks';

import { errorOf } from '../../lib/api-error';
import { WEBHOOK_NAMES, webhookKind } from '../../lib/webhook';
import { Button, Field, inputClass, quietButton, Section } from './ui';

/** The server gives the webhook 4 seconds, and does little else. */
const ANSWERS_MS = 20_000;

export type Contact = {
  /** The owner's address, where messages go without a webhook. */
  email: string;
  webhook: string | null;
  /** How many messages a day we email for one show. */
  emailsPerDay: number;
};

export default function ContactSection({ showId, contact }: { showId: string; contact: Contact }) {
  const [saved, setSaved] = useState(contact.webhook);
  const [typed, setTyped] = useState(contact.webhook ?? '');
  const [busy, setBusy] = useState<'testing' | 'removing' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);

  const save = async (url: string | null) => {
    const pressed = document.activeElement;
    const pressedAt = scrollY;
    setBusy(url === null ? 'removing' : 'testing');
    setProblem(null);
    const response = await fetch(`/api/shows/${encodeURIComponent(showId)}/contact-webhook`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(ANSWERS_MS)
    }).catch(() => null);
    const answer = response?.ok ? ((await response.json().catch(() => null)) as { url: string | null } | null) : null;
    if (answer) {
      setSaved(answer.url);
      setTyped(answer.url ?? '');
    } else {
      setProblem(await errorOf(response?.ok ? null : response));
    }
    setBusy(null);
    // Refused, the field's note says why; back to email, the button pressed goes.
    // Taken, that button is still there and keeps the focus. An owner who has
    // scrolled on to read something else isn't pulled back.
    if (!answer?.url && document.activeElement === pressed) field.current?.focus({ preventScroll: scrollY !== pressedAt });
  };

  return (
    <Section id="contact" title="Contact form" lede="Where messages from your site’s contact page go. A change here applies at once, without publishing.">
      <p class="max-w-prose text-[15px] text-soft" role="status">
        {saved ? (
          <>
            Messages go to <strong class="text-ink">{WEBHOOK_NAMES[webhookKind(saved)]}</strong>. If it doesn’t take one, we email it
            to {contact.email}.
          </>
        ) : (
          <>
            We email messages to <strong class="break-words text-ink">{contact.email}</strong>, up to {contact.emailsPerDay} a day.
          </>
        )}
      </p>
      <form
        class="space-y-4"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!busy) void save(typed);
        }}
      >
        <Field
          label="Send them to a webhook instead"
          hint="From Discord, Slack, or anything that takes JSON, such as Zapier or Make. We send a test message first."
          error={problem}
        >
          {({ id, describedBy, invalid }) => (
            <input
              ref={field}
              id={id}
              type="url"
              autocomplete="off"
              autocapitalize="none"
              spellcheck={false}
              placeholder="https://discord.com/api/webhooks/…"
              value={typed}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              onInput={(event) => {
                setTyped(event.currentTarget.value);
                setProblem(null);
              }}
              class={`${inputClass} font-mono`}
            />
          )}
        </Field>
        <div class="flex flex-wrap gap-3">
          <Button type="submit" class={quietButton} off={Boolean(busy) || !typed.trim() || typed.trim() === saved}>
            {busy === 'testing' ? 'Sending a test…' : 'Test and use it'}
          </Button>
          {saved && (
            <Button class={quietButton} off={Boolean(busy)} onClick={() => void save(null)}>
              {busy === 'removing' ? 'Switching…' : 'Email me instead'}
            </Button>
          )}
        </div>
      </form>
    </Section>
  );
}
