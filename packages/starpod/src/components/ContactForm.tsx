import { useEffect, useRef, useState } from 'preact/hooks';

import { CONTACT_LIMITS, CONTACT_TIMEOUTS_MS } from '../lib/contact';
import { AlertIcon } from './icons';

type Status =
  | { state: 'idle' }
  | { state: 'sending' }
  | { state: 'sent'; message: string }
  | { state: 'error'; title: string; message: string };

const NOT_SENT = 'Message not sent';
// It may have been delivered, so this doesn't say it wasn't.
const TIMED_OUT: Status = {
  state: 'error',
  title: 'Sending timed out',
  message:
    'We can’t tell whether your message reached us. It’s still here, so you can send it again.'
};

const FIELD =
  'block w-full rounded-thumb border border-line bg-surface px-4 py-3 text-ink placeholder:text-muted outline-none! transition-[border-color,box-shadow] duration-200 focus:border-accent focus:ring-4 focus:ring-accent-soft';
const LABEL = 'text-ink mb-2 block text-md leading-5 font-semibold';

// `required` takes spaces for an answer; this doesn't.
const refuseBlank = (message: string) => (e: Event) => {
  const field = e.currentTarget as HTMLInputElement | HTMLTextAreaElement;
  field.setCustomValidity(field.value && !field.value.trim() ? message : '');
};

// Not `maxLength`, which would cut a pasted message short without a word.
const checkMessage = (e: Event) => {
  const field = e.currentTarget as HTMLTextAreaElement;
  const length = field.value.trim().length;
  field.setCustomValidity(
    field.value && !length
      ? 'Write a message.'
      : length > CONTACT_LIMITS.message
        ? `Keep your message to ${CONTACT_LIMITS.message.toLocaleString('en-US')} characters. It is ${length.toLocaleString('en-US')}.`
        : ''
  );
};

export default function ContactForm() {
  const [status, setStatus] = useState<Status>({ state: 'idle' });
  const confirmation = useRef<HTMLDivElement>(null);

  // The form, and the focus in it, give way to the confirmation.
  useEffect(() => {
    if (status.state === 'sent') {
      confirmation.current?.focus();
    }
  }, [status.state]);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (status.state === 'sending') {
      return;
    }
    setStatus({ state: 'sending' });

    const formData = new FormData(e.target as HTMLFormElement);
    const signal = AbortSignal.timeout(CONTACT_TIMEOUTS_MS.form);
    try {
      const response = await fetch('/api/contact', {
        method: 'POST',
        body: formData,
        signal
      });
      // The server's wait for the delivery ran out, or the host's for the server.
      if (response.status === 504) {
        setStatus(TIMED_OUT);
        return;
      }
      const data = await response.json().catch(() => ({}));
      const message: string | undefined = data.message ?? data.error?.message;

      setStatus(
        response.ok
          ? { state: 'sent', message: message ?? 'Thanks! Your message is on its way.' }
          : {
              state: 'error',
              title: NOT_SENT,
              message: message ?? 'Your message didn’t go through. Please try again.'
            }
      );
    } catch {
      setStatus(
        signal.aborted
          ? TIMED_OUT
          : {
              state: 'error',
              title: NOT_SENT,
              message: 'We couldn’t reach the server. Check your connection and try again.'
            }
      );
    }
  }

  if (status.state === 'sent') {
    return (
      <div
        class="border-line bg-surface max-w-xl rounded-card border p-6"
        ref={confirmation}
        role="status"
        tabIndex={-1}
      >
        <p class="text-ink m-0 text-2xl leading-7 font-bold">Message sent</p>
        <p class="text-text mt-1 mb-0">{status.message}</p>
      </div>
    );
  }

  const sending = status.state === 'sending';

  return (
    <form class="flex max-w-xl flex-col gap-5" data-props-for="form-state" onSubmit={submit}>
      <div class="grid gap-5 sm:grid-cols-2">
        <div class="ep-field" data-props-for="field">
          <label class={LABEL} for="name">
            Name
          </label>
          <input
            autocomplete="name"
            class={FIELD}
            id="name"
            maxLength={CONTACT_LIMITS.name}
            name="name"
            onInput={refuseBlank('Enter your name.')}
            required
            type="text"
          />
        </div>
        <div class="ep-field" data-props-for="field">
          <label class={LABEL} for="email">
            Email
          </label>
          <input
            autocomplete="email"
            class={FIELD}
            id="email"
            maxLength={CONTACT_LIMITS.email}
            name="email"
            required
            type="email"
          />
        </div>
      </div>

      <div class="ep-field" data-props-for="field">
        <label class={LABEL} for="message">
          Message
        </label>
        <textarea
          class={`${FIELD} min-h-40 resize-y`}
          id="message"
          name="message"
          onInput={checkMessage}
          placeholder="A question, a topic for the show, a guest we should invite…"
          required
        />
      </div>

      {status.state === 'error' && (
        <div
          class="text-ink border-accent bg-accent-soft flex gap-3 rounded-row border px-4 py-3 text-md leading-5"
          role="alert"
        >
          <AlertIcon class="text-accent-ink flex-none" />
          <div>
            <p class="m-0 font-bold">{status.title}</p>
            <p class="m-0">{status.message}</p>
          </div>
        </div>
      )}

      <div>
        {/* Not `disabled`, which would drop the focus to the page. */}
        <button
          aria-disabled={sending}
          class="button-secondary ep-send w-full justify-center aria-disabled:cursor-progress aria-disabled:opacity-70 sm:w-auto"
          type="submit"
        >
          {sending ? 'Sending…' : 'Send message'}
        </button>
      </div>
    </form>
  );
}
