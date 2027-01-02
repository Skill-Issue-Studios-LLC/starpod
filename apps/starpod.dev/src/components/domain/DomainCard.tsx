/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';

import { goesLive } from '../../lib/product';
import { Button, focusIsFree } from '../settings/ui';
import { ApiError, isGone, type DomainsApi, type DomainView } from './api';
import RecordsTable from './RecordsTable';
import StatusLine from './StatusLine';

/** How often a domain waiting for DNS is checked. */
const POLL_MS = 10_000;

function useSecondsSince(time: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return time === null ? null : Math.max(0, Math.round((now - time) / 1000));
}

/**
 * Keeps checking the domain while it waits for DNS, and, live or not, when
 * the tab comes back into view: another tab may have removed it.
 */
function usePolling(
  view: DomainView,
  api: DomainsApi,
  onChange: (view: DomainView) => void,
  /** While removing: no checks, and none still out may land. */
  paused: boolean,
  onGone: () => void
) {
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  /** The check on its way, if one is. */
  const out = useRef<Promise<void> | null>(null);
  const waiting = view.state === 'awaiting_dns' && !paused;

  useEffect(() => {
    if (paused) return;
    let stopped = false;
    const check = () => {
      if (out.current || document.visibilityState === 'hidden') return;
      out.current = (async () => {
        try {
          const next = await api.refresh(view.name);
          if (stopped) return;
          onChange(next);
          setCheckedAt(Date.now());
        } catch (error) {
          // Gone for good: show the connect form. Anything else is retried on the next tick.
          if (!stopped && isGone(error)) onGone();
        } finally {
          out.current = null;
        }
      })();
    };
    const timer = waiting ? setInterval(check, POLL_MS) : undefined;
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [view.name, waiting, paused]);

  return {
    checkedAt: waiting ? checkedAt : null,
    /**
     * Waits for a check still out. A check can take the domain live and
     * rebuild the site with it; removal must come after, so the server sees
     * it live and rebuilds on the free address.
     */
    settled: () => out.current ?? Promise.resolve()
  };
}

/** One connected domain: its status, what to do next, and how to remove it. */
export default function DomainCard({
  view,
  api,
  freeAddress,
  canGoLive,
  paused,
  connected,
  onChange,
  onRemoved
}: {
  view: DomainView;
  api: DomainsApi;
  freeAddress: string;
  canGoLive: boolean;
  paused: boolean;
  /** Just connected here, so the form that had focus is gone and the card takes it. */
  connected: boolean;
  onChange: (view: DomainView) => void;
  onRemoved: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (connected && focusIsFree()) heading.current?.focus();
  }, []);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  // Remove is replaced by the question it asks, so focus moves to the
  // question, and back to Remove when the answer is no.
  const question = useRef<HTMLDivElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  const asked = useRef(false);
  useEffect(() => {
    if (confirming) question.current?.focus();
    else if (asked.current) removeButton.current?.focus();
    asked.current = confirming;
  }, [confirming]);
  const { checkedAt, settled } = usePolling(view, api, onChange, removing, onRemoved);
  const seconds = useSecondsSince(checkedAt);
  const [problem, setProblem] = useState<string | null>(null);

  const remove = async () => {
    setRemoving(true);
    setProblem(null);
    try {
      await settled();
      await api.remove(view.name, view.since).catch((error: unknown) => {
        // Already gone is what Remove wanted.
        if (!isGone(error)) throw error;
      });
      onRemoved();
    } catch (error) {
      setProblem(
        error instanceof ApiError
          ? error.message
          : 'Could not remove it. Try again.'
      );
      setRemoving(false);
    }
  };

  const live = view.state === 'live';
  const waitingDns = view.state === 'awaiting_dns';

  return (
    <article
      class={`rounded-frame bg-panel space-y-6 p-5 ring-1 sm:p-7 ${
        view.status.tone === 'action'
          ? 'ring-iris/40'
          : live
            ? 'ring-aqua/30'
            : 'ring-hair'
      }`}
      aria-labelledby="domain-name"
    >
      <header class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="text-faint text-[13px] tracking-wide uppercase">
            Your domain
          </p>
          <h3
            ref={heading}
            tabIndex={-1}
            id="domain-name"
            class="outline-none font-display mt-1 text-2xl font-semibold tracking-tight break-all"
          >
            {view.name}
          </h3>
          {view.www && (
            <p class="text-faint mt-1 text-[13px]">
              <span class="font-mono">{view.www}</span> redirects here.
            </p>
          )}
        </div>
        <div class="flex gap-2">
          {live && canGoLive && (
            <a
              href={`https://${view.name}`}
              target="_blank"
              rel="noreferrer"
              class="text-soft ring-hair-strong hover:text-ink hover:ring-aqua rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1 transition"
            >
              Visit site<span class="sr-only"> (opens in a new tab)</span> ↗
            </a>
          )}
          {!confirming && (
            <button
              type="button"
              ref={removeButton}
              onClick={() => setConfirming(true)}
              class="text-muted ring-hair-strong hover:text-ink hover:ring-iris rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1 transition"
            >
              Remove
            </button>
          )}
        </div>
      </header>

      {confirming && (
        <div
          ref={question}
          tabIndex={-1}
          class="bg-night ring-hair-strong space-y-3 rounded-xl p-4 ring-1 outline-none"
          role="group"
          aria-label="Confirm removal"
          aria-describedby="remove-domain-question"
        >
          <p id="remove-domain-question" class="text-soft text-[15px]">
            {live
              ? `Remove ${view.name}? Your site goes back to ${freeAddress}. You can connect it again any time.`
              : `Stop connecting ${view.name}? Remove the records you added for it, too.`}
          </p>
          <div class="flex gap-2">
            <Button
              onClick={remove}
              off={removing}
              class="bg-iris text-deep hover:bg-ink rounded-full px-4 py-1.5 text-[13px] font-semibold transition off:opacity-60"
            >
              {removing ? 'Removing…' : `Yes, remove it`}
            </Button>
            <Button
              onClick={() => setConfirming(false)}
              off={removing}
              class="text-muted ring-hair-strong hover:text-ink rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1 transition off:opacity-60"
            >
              Keep it
            </Button>
          </div>
        </div>
      )}
      {problem && (
        <p role="alert" class="text-iris text-[15px]">
          {problem}
        </p>
      )}

      <div aria-live="polite">
        <StatusLine status={view.status} />
      </div>

      {waitingDns && (
        <div class="space-y-4">
          <div class="space-y-1">
            <h4 class="text-ink font-semibold">
              {view.provider
                ? `Add ${view.records.length === 1 ? 'this record' : 'these records'} at ${view.provider.name}`
                : `Add ${view.records.length === 1 ? 'this record' : 'these records'} where you manage your domain`}
            </h4>
            <p class="text-muted text-[15px]">
              {view.provider ? (
                <>
                  Your DNS is at {view.provider.name}.{' '}
                  <a
                    href={view.provider.helpUrl}
                    target="_blank"
                    rel="noreferrer"
                    class="text-aqua underline underline-offset-4 hover:text-ink"
                  >
                    How to add records at {view.provider.name}
                    <span class="sr-only"> (opens in a new tab)</span> →
                  </a>
                </>
              ) : (
                'Usually that is where you bought it. Look for “DNS”, “DNS records” or “Advanced DNS”.'
              )}
            </p>
            {view.proving && (
              <p class="text-soft text-[15px]">
                Step 1 of 2: this record shows the domain is yours. Once we find it, we show you the records that point
                the domain at your site.
              </p>
            )}
            {view.provider?.tip && !view.proving && (
              <p class="text-soft text-[15px]">{view.provider.tip}</p>
            )}
          </div>
          <RecordsTable records={view.records} />
          {view.releasesAt && (
            <p class="text-faint text-[13px]">
              If it hasn’t connected by{' '}
              {new Date(view.releasesAt).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}, Studio
              lets the name go so it isn’t held for nothing. You can connect it again.
            </p>
          )}
          {!canGoLive && (
            <p class="text-faint text-[13px]">
              Once it connects, your site moves here {goesLive(paused)}.
            </p>
          )}
        </div>
      )}

      {seconds !== null && (
        <p class="text-faint text-[13px]" aria-hidden="true">
          Checked {seconds < 2 ? 'just now' : `${seconds}s ago`} · checking
          automatically
        </p>
      )}
    </article>
  );
}
