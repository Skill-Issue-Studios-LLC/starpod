import { useEffect, useRef, useState } from 'preact/hooks';

import CopyButton from '../domain/CopyButton';
import { errorOf } from '../../lib/api-error';
import { CONTACT, FREE_DAYS, PAID_BY_ANOTHER_EMAIL, PRICE } from '../../lib/product';
import type { Plan } from '../../server/model';
import { Button, focusIsFree, inputClass, quietButton, Section, textButton } from './ui';

const SAYS: Record<Plan['state'], string> = {
  trial: 'You’re previewing for free. Start Standard, $19 a month, to publish your site and connect your domain.',
  active: 'Standard, $19 a month. Your card, receipts and canceling are in the billing portal.',
  past_due: 'Your last payment didn’t go through. Update your card to keep your site live.',
  paused: `Your subscription is paused, so your site is offline. Resume it in the billing portal, or write to ${CONTACT}, and it comes back as you left it.`,
  canceled: 'Standard has ended, so your site is offline. Start it again and it comes back as you left it.'
};

/** To the minute and with its zone: the card is charged then, which may be a day earlier where the owner is than in UTC. */
const moment = (at: number, timeZone: string | undefined) =>
  new Date(at).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone, timeZoneName: 'short' });

const says = (plan: Plan['state'], getsFreeTrial: boolean, freeUntil: number | null, timeZone: string | undefined) => {
  if (plan === 'trial' && getsFreeTrial) {
    return `You’re previewing for free. Start Standard to publish your site and connect your domain: free for ${FREE_DAYS} days, then $${PRICE} a month. You add a card to start, and can cancel before it’s charged.`;
  }
  if (plan === 'active' && freeUntil) {
    return `Standard, free until ${moment(freeUntil, timeZone)}, then $${PRICE} a month unless you cancel. Your card, receipts and canceling are in the billing portal.`;
  }
  return SAYS[plan];
};

export default function PlanSection(props: {
  showId: string;
  plan: Plan['state'];
  /** Starting Standard starts its free trial. */
  getsFreeTrial: boolean;
  /** When the free trial under way ends, in ms. */
  freeUntil: number | null;
  /** Standard's checkout, which publishes on the way back. */
  onSubscribe: () => void;
  busy: boolean;
  /** The show's claim link, while one is out. */
  claimUrl: string | null;
}) {
  // The server doesn't know the owner's zone, and the first render has to match its own.
  const [timeZone, setTimeZone] = useState<string | undefined>('UTC');
  useEffect(() => setTimeZone(undefined), []);
  const subscribed = props.plan === 'active' || props.plan === 'past_due' || props.plan === 'paused';
  // Back from Manage billing (api/shows/[id]/billing.ts), which someone else's email paid for.
  const [refused, setRefused] = useState(false);
  useEffect(() => setRefused(new URLSearchParams(location.search).get('billing') === 'refused'), []);
  return (
    <Section id="plan" title="Plan" lede="Sold by Skill Issue Studios through Polar, which handles payment and sales tax.">
      <div class="flex flex-wrap items-center justify-between gap-4">
        <p class={`max-w-prose text-[15px] ${props.plan === 'past_due' ? 'text-iris' : 'text-soft'}`} role={props.plan === 'past_due' ? 'alert' : undefined}>
          {says(props.plan, props.getsFreeTrial, props.freeUntil, timeZone)}
        </p>
        {subscribed && (
          <a class={quietButton} href={`/api/shows/${props.showId}/billing`}>
            {props.plan === 'past_due' ? 'Update your card' : 'Manage billing'}
          </a>
        )}
        {props.plan === 'canceled' && (
          <Button class={quietButton} off={props.busy} onClick={props.onSubscribe}>
            Start Standard again
          </Button>
        )}
      </div>
      {refused && subscribed && (
        <p class="max-w-prose text-[15px] text-iris" role="alert">
          {PAID_BY_ANOTHER_EMAIL}
        </p>
      )}
      {props.plan === 'trial' && <HandOver showId={props.showId} claimUrl={props.claimUrl} />}
    </Section>
  );
}

/** A claim link: whoever opens it and signs in takes the show over. */
function HandOver(props: { showId: string; claimUrl: string | null }) {
  const [url, setUrl] = useState(props.claimUrl);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Making the link and withdrawing it each replace what was pressed, so
  // focus goes to what is there instead.
  const link = useRef<HTMLInputElement>(null);
  const create = useRef<HTMLButtonElement>(null);
  const had = useRef(url !== null);
  useEffect(() => {
    if (had.current === (url !== null)) return;
    had.current = url !== null;
    if (focusIsFree()) (link.current ?? create.current)?.focus();
  }, [url]);
  const endpoint = `/api/shows/${encodeURIComponent(props.showId)}/claim`;

  const call = async (method: 'POST' | 'DELETE') => {
    setBusy(true);
    setProblem(null);
    const response = await fetch(endpoint, { method }).catch(() => null);
    const withdrawn = response?.status === 204;
    const body = response?.ok && !withdrawn ? ((await response.json().catch(() => null)) as { url: string } | null) : null;
    // Even when its answer is cut off, a new link has replaced the old one.
    if (response?.ok) setUrl(body?.url ?? null);
    if (!body && !withdrawn) setProblem(await errorOf(response?.ok ? null : response));
    setBusy(false);
  };

  return (
    <div class="space-y-4 rounded-2xl bg-panel p-5 ring-1 ring-hair">
      <div>
        <h3 class="text-[15px] font-semibold text-ink">Hand this site over</h3>
        <p class="mt-1 max-w-prose text-[14px] text-muted">
          Whoever opens the link and signs in becomes the site’s owner, and can subscribe.
        </p>
      </div>
      {url ? (
        <div class="space-y-3">
          <div class="flex items-center gap-2">
            <input
              ref={link}
              type="text"
              readOnly
              value={url}
              aria-label="Claim link"
              class={`${inputClass} font-mono text-[13px]`}
              onFocus={(event) => event.currentTarget.select()}
            />
            <CopyButton value={url} label="claim link" />
          </div>
          <div class="flex flex-wrap items-center gap-4">
            <Button class={textButton} off={busy} onClick={() => call('POST')}>
              Make a new link
            </Button>
            <Button class={textButton} off={busy} onClick={() => call('DELETE')}>
              Withdraw
            </Button>
          </div>
        </div>
      ) : (
        <Button buttonRef={create} class={quietButton} off={busy} onClick={() => call('POST')}>
          Create link
        </Button>
      )}
      {problem && (
        <p class="text-[14px] text-iris" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
