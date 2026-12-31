/** @jsxImportSource preact */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';

import { goesLive } from '../../lib/product';
import { domainsApi, type DomainView, SITE_URL_EVENT } from './api';
import ConnectForm from './ConnectForm';
import CopyButton from './CopyButton';
import DomainCard from './DomainCard';

/**
 * What the Domain section of a show's settings holds: the free address, and either the
 * domain in use or the form to connect one.
 */
export default function DomainSettings(props: {
  showId: string;
  slug: string;
  sitesDomain: string;
  canGoLive: boolean;
  paused: boolean;
}) {
  const { showId, slug, sitesDomain, canGoLive, paused } = props;
  const api = useMemo(() => domainsApi(showId), [showId]);
  const freeAddress = `${slug}.${sitesDomain}`;

  const [domains, setDomains] = useState<DomainView[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Removing the domain takes the card with it, so focus goes to what is in
  // its place: the offer to connect another.
  const [removed, setRemoved] = useState(false);
  /** The name connected on this visit. */
  const [connected, setConnected] = useState<string | null>(null);
  const connect = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (!removed) return;
    connect.current?.focus();
    setRemoved(false);
  }, [removed]);

  useEffect(() => {
    api
      .list()
      .then(({ domains }) => setDomains(domains))
      .catch(() =>
        setProblem('Could not load your domain. Reload the page to try again.')
      );
  }, [api]);

  const current = domains?.[0];

  // The settings page is its own island: tell it where the site is now, so
  // its links follow a domain going live or being removed.
  // The server's rule (siteUrl): the live domain, or a kept one being
  // checked again, else the free address.
  const live = domains?.find((domain) => domain.state === 'live' || domain.kept);
  const siteUrl = domains && `https://${live?.name ?? freeAddress}`;
  useEffect(() => {
    if (siteUrl) dispatchEvent(new CustomEvent(SITE_URL_EVENT, { detail: siteUrl }));
  }, [siteUrl]);

  return (
    <div class="space-y-8">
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
          paused={paused}
          connected={connected === current.name}
          onChange={(view) => setDomains((all) => (all ?? []).map((d) => (d.name === view.name ? view : d)))}
          onRemoved={() => {
            setDomains((all) => (all ?? []).filter((d) => d.name !== current.name));
            setRemoved(true);
          }}
        />
      )}

      {domains !== null && !current && (
        <div class="rounded-frame bg-panel ring-hair max-w-3xl space-y-5 p-5 ring-1 sm:p-7">
          <div class="space-y-1">
            <h3 ref={connect} tabIndex={-1} class="text-lg font-semibold outline-none">
              Connect a domain you own
            </h3>
            <p class="text-muted text-[15px] leading-relaxed">
              Standard doesn’t include a domain. Bring the one you already
              own: you buy and renew it with any registrar, and we show you
              the exact records to add, first one that shows it is yours, then check them for you until it
              works and HTTPS is on.
              {!canGoLive && ` Your site moves to it ${goesLive(paused)}.`}
            </p>
          </div>
          <ConnectForm
            api={api}
            sitesDomain={sitesDomain}
            onConnected={(view) => {
              setConnected(view.name);
              setDomains([view]);
            }}
          />
        </div>
      )}
    </div>
  );
}
