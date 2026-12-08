/** @jsxImportSource preact */
import { useEffect, useMemo, useState } from 'preact/hooks';

import { domainsApi, type DomainView } from './api';
import ConnectForm from './ConnectForm';
import CopyButton from './CopyButton';
import DomainCard from './DomainCard';
import DomainSearch, { type Choice } from './DomainSearch';
import RegistrantForm from './RegistrantForm';

/**
 * The Domain section of a show's settings: the free address, and either the
 * domain in use or the two ways to get one.
 */
export default function DomainSettings(props: {
  showId: string;
  slug: string;
  sitesDomain: string;
  canGoLive: boolean;
}) {
  const { showId, slug, sitesDomain, canGoLive } = props;
  const api = useMemo(() => domainsApi(showId), [showId]);
  const freeAddress = `${slug}.${sitesDomain}`;

  const [domains, setDomains] = useState<DomainView[] | null>(null);
  const [email, setEmail] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [choice, setChoice] = useState<Choice | null>(null);

  useEffect(() => {
    api
      .list()
      .then(({ domains, email }) => {
        setDomains(domains);
        setEmail(email);
      })
      .catch(() =>
        setProblem('Could not load your domain. Reload the page to try again.')
      );
    // Back from checkout: the domain shows its own progress; drop the marker.
    const url = new URL(location.href);
    if (url.searchParams.has('domain')) {
      url.searchParams.delete('domain');
      history.replaceState(history.state, '', url);
    }
  }, [api]);

  const replace = (view: DomainView) =>
    setDomains((list) => [
      view,
      ...(list ?? []).filter((d) => d.name !== view.name)
    ]);
  const drop = (name: string) =>
    setDomains((list) => (list ?? []).filter((d) => d.name !== name));

  const current = domains?.find((d) => d.state !== 'failed');
  const failed = domains?.filter((d) => d.state === 'failed') ?? [];

  return (
    <section aria-labelledby="domain-heading" class="space-y-8">
      <div class="space-y-2">
        <h2
          id="domain-heading"
          class="font-display text-3xl font-semibold tracking-tight"
        >
          Domain
        </h2>
        <p class="text-soft max-w-2xl">Where listeners find your show.</p>
      </div>

      <div class="rounded-frame bg-panel ring-hair flex flex-wrap items-center justify-between gap-4 px-5 py-4 ring-1 sm:px-7">
        <div class="min-w-0">
          <p class="text-faint text-[13px] tracking-wide uppercase">
            Free address
          </p>
          <p class="text-ink mt-1 font-mono break-all">{freeAddress}</p>
        </div>
        <div class="flex items-center gap-3">
          <p class="text-faint hidden text-[13px] md:block">
            Always works, with or without a domain.
          </p>
          <CopyButton value={`https://${freeAddress}`} label="free address" />
        </div>
      </div>

      {problem && (
        <p role="alert" class="text-iris text-[15px]">
          {problem}
        </p>
      )}

      {domains === null && !problem && (
        <div
          class="rounded-frame bg-panel ring-hair h-40 ring-1 motion-safe:animate-pulse"
          role="status"
        >
          <span class="sr-only">Loading…</span>
        </div>
      )}

      {current && (
        <DomainCard
          key={current.name}
          view={current}
          api={api}
          freeAddress={freeAddress}
          canGoLive={canGoLive}
          onChange={replace}
          onRemoved={() => drop(current.name)}
        />
      )}

      {failed.map((view) => (
        <DomainCard
          key={view.name}
          view={view}
          api={api}
          freeAddress={freeAddress}
          canGoLive={canGoLive}
          onChange={replace}
          onRemoved={() => drop(view.name)}
        />
      ))}

      {domains !== null && !current && (
        <div class="space-y-5">
          <div class="max-w-3xl space-y-1">
            <h3 class="text-ink font-semibold">Use your own domain</h3>
            <p class="text-muted text-[15px] leading-relaxed">
              Standard doesn’t include a domain. Connect one you already own, or
              buy one here: you pay the registrar’s price for it, and it’s
              registered in your name.
              {!canGoLive && ' Your site moves to it when you start Standard.'}
            </p>
          </div>

          {choice ? (
            <div class="rounded-frame bg-panel ring-hair p-5 ring-1 sm:p-7">
              <RegistrantForm
                api={api}
                choice={choice}
                email={email}
                onBack={() => setChoice(null)}
              />
            </div>
          ) : (
            <div class="grid gap-5 lg:grid-cols-2 lg:items-start">
              <div class="rounded-frame bg-panel ring-hair min-w-0 space-y-5 p-5 ring-1 sm:p-7">
                <div class="space-y-1">
                  <h4 class="text-lg font-semibold">
                    Connect a domain you own
                  </h4>
                  <p class="text-muted text-[15px]">
                    We show you the exact records to add, then check them for
                    you until it works.
                  </p>
                </div>
                <ConnectForm
                  api={api}
                  sitesDomain={sitesDomain}
                  onConnected={(view) => setDomains([view])}
                />
              </div>
              <div class="rounded-frame bg-panel ring-hair min-w-0 space-y-5 p-5 ring-1 sm:p-7">
                <div class="space-y-1">
                  <h4 class="text-lg font-semibold">Find a new domain</h4>
                  <p class="text-muted text-[15px]">
                    Pay once a year at the registrar’s price. We set it up;
                    there are no records to add.
                  </p>
                </div>
                <DomainSearch api={api} slug={slug} onChoose={setChoice} />
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
