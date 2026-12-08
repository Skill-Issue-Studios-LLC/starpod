/** @jsxImportSource preact */
import { useEffect, useRef, useState } from 'preact/hooks';

import { ApiError, type DomainsApi, type DomainView } from './api';
import RecordsTable from './RecordsTable';
import StatusLine from './StatusLine';

/** How often each state is checked: DNS changes slowly, an order quickly. */
const POLL_MS: Partial<Record<DomainView['state'], number>> = {
  awaiting_dns: 10_000,
  checkout: 3_000,
  registering: 3_000
};

function useSecondsSince(time: number | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return time === null ? null : Math.max(0, Math.round((now - time) / 1000));
}

/** Keeps checking the domain while something is pending, and when the tab comes back into view. */
function usePolling(
  view: DomainView,
  api: DomainsApi,
  onChange: (view: DomainView) => void
) {
  const [checkedAt, setCheckedAt] = useState(() => Date.now());
  const busy = useRef(false);
  const every = POLL_MS[view.state];

  useEffect(() => {
    if (!every) return;
    const check = async () => {
      if (busy.current || document.visibilityState === 'hidden') return;
      busy.current = true;
      try {
        onChange(await api.refresh(view.name));
        setCheckedAt(Date.now());
      } catch {
        // A missed check is retried on the next tick.
      } finally {
        busy.current = false;
      }
    };
    const timer = setInterval(check, every);
    const onVisible = () => document.visibilityState === 'visible' && check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [view.name, view.state, every]);

  return { checkedAt: every ? checkedAt : null };
}

const PURCHASE_STEPS = [
  'Paid',
  'Registered to you',
  'Connected, HTTPS on'
] as const;

function PurchaseSteps({ state }: { state: DomainView['state'] }) {
  const done = state === 'checkout' ? 0 : state === 'registering' ? 1 : 3;
  return (
    <ol
      class="flex flex-wrap gap-x-6 gap-y-2 text-[15px]"
      aria-label="Progress"
    >
      {PURCHASE_STEPS.map((step, i) => {
        const current = i === done;
        return (
          <li
            key={step}
            class="flex items-center gap-2"
            aria-current={current ? 'step' : undefined}
          >
            <span
              class={`grid size-5 place-items-center rounded-full text-[11px] font-bold ${
                i < done
                  ? 'bg-aqua text-deep'
                  : current
                    ? 'text-aqua ring-aqua ring-1'
                    : 'text-faint ring-hair-strong ring-1'
              }`}
              aria-hidden="true"
            >
              {i < done ? '✓' : i + 1}
            </span>
            <span
              class={
                i < done ? 'text-soft' : current ? 'text-ink' : 'text-faint'
              }
            >
              {step}
              {i < done && <span class="sr-only"> (done)</span>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** One connected or purchased domain: its status, what to do next, and how to remove it. */
export default function DomainCard({
  view,
  api,
  freeAddress,
  canGoLive,
  onChange,
  onRemoved
}: {
  view: DomainView;
  api: DomainsApi;
  freeAddress: string;
  canGoLive: boolean;
  onChange: (view: DomainView) => void;
  onRemoved: () => void;
}) {
  const { checkedAt } = usePolling(view, api, onChange);
  const seconds = useSecondsSince(checkedAt);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const remove = async () => {
    setRemoving(true);
    setProblem(null);
    try {
      await api.remove(view.name);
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
  const purchasing = view.state === 'checkout' || view.state === 'registering';
  const hasTwin =
    view.www && (waitingDns || live || view.state === 'registering');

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
            {view.source === 'own' ? 'Your domain' : 'Bought through Starpod'}
          </p>
          <h3
            id="domain-name"
            class="font-display mt-1 text-2xl font-semibold tracking-tight break-all"
          >
            {view.name}
          </h3>
          {hasTwin && (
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
          {view.removable && !confirming && (
            <button
              type="button"
              onClick={() => setConfirming(true)}
              class="text-muted ring-hair-strong hover:text-ink hover:ring-iris rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1 transition"
            >
              {view.state === 'failed'
                ? 'Dismiss'
                : view.state === 'checkout'
                  ? 'Cancel'
                  : 'Remove'}
            </button>
          )}
        </div>
      </header>

      {confirming && (
        <div
          class="bg-night ring-hair-strong space-y-3 rounded-xl p-4 ring-1"
          role="group"
          aria-label="Confirm removal"
        >
          <p class="text-soft text-[15px]">
            {view.state === 'live'
              ? `Remove ${view.name}? Your site goes back to ${freeAddress}. You can connect it again any time.`
              : view.state === 'awaiting_dns'
                ? `Stop connecting ${view.name}? Remove the records you added for it, too.`
                : `Drop ${view.name}?`}
          </p>
          <div class="flex gap-2">
            <button
              type="button"
              onClick={remove}
              disabled={removing}
              class="bg-iris text-deep hover:bg-ink rounded-full px-4 py-1.5 text-[13px] font-semibold transition disabled:opacity-60"
            >
              {removing ? 'Removing…' : `Yes, remove it`}
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              class="text-muted ring-hair-strong hover:text-ink rounded-full px-4 py-1.5 text-[13px] font-semibold ring-1 transition"
            >
              Keep it
            </button>
          </div>
        </div>
      )}
      {problem && (
        <p role="alert" class="text-iris text-[15px]">
          {problem}
        </p>
      )}

      {purchasing && <PurchaseSteps state={view.state} />}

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
                    class="text-aqua underline-offset-4 hover:underline"
                  >
                    How to add records at {view.provider.name}
                    <span class="sr-only"> (opens in a new tab)</span> →
                  </a>
                </>
              ) : (
                'Usually that is where you bought it. Look for “DNS”, “DNS records” or “Advanced DNS”.'
              )}
            </p>
            {view.provider?.tip && (
              <p class="text-soft text-[15px]">{view.provider.tip}</p>
            )}
          </div>
          <RecordsTable records={view.records} />
          {!canGoLive && (
            <p class="text-faint text-[13px]">
              Once it connects, your site moves here when you start Standard.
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
