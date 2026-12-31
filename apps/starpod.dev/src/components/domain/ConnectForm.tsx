/** @jsxImportSource preact */
import { useEffect, useState } from 'preact/hooks';

import { Button } from '../settings/ui';
import type { ConnectName } from '../../lib/domain-name';
import { readDomain } from '../../lib/domain-syntax';
import { ApiError, type DomainsApi, type DomainView, nameToConnect } from './api';

/** Takes a domain the customer owns and starts connecting it. */
export default function ConnectForm({
  api,
  sitesDomain,
  onConnected
}: {
  api: DomainsApi;
  sitesDomain: string;
  onConnected: (view: DomainView) => void;
}) {
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const read = readDomain(value, sitesDomain);
  const host = read.ok ? read.host : null;

  // Which name connects, and whether www comes with it, once typing pauses.
  const [connects, setConnects] = useState<{ host: string; domain: ConnectName } | null>(null);
  useEffect(() => {
    if (!host) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      // Without an answer the hint stays general; Connect asks the server anyway.
      const parsed = await nameToConnect(host, controller.signal).catch(() => null);
      if (parsed?.ok && !controller.signal.aborted) setConnects({ host, domain: parsed.domain });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [host]);
  const domain = host !== null && connects?.host === host ? connects.domain : null;

  const submit = async (event: Event) => {
    event.preventDefault();
    if (!read.ok) {
      setProblem(read.problem);
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      onConnected(await api.connect(read.host));
    } catch (error) {
      setProblem(
        error instanceof ApiError
          ? error.message
          : 'Could not connect it. Try again.'
      );
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} class="space-y-3" noValidate>
      <label for="connect-domain" class="text-muted block text-[15px]">
        Your domain
      </label>
      <div class="flex flex-col gap-2 sm:flex-row">
        <input
          id="connect-domain"
          type="text"
          inputMode="url"
          autoComplete="off"
          autoCapitalize="none"
          spellcheck={false}
          placeholder="myshow.fm"
          value={value}
          onInput={(event) => {
            setValue(event.currentTarget.value);
            setProblem(null);
          }}
          aria-invalid={problem ? true : undefined}
          aria-describedby="connect-hint"
          class="bg-night text-ink ring-hair-strong placeholder:text-faint focus:ring-aqua min-w-0 flex-1 rounded-xl px-4 py-3 font-mono ring-1 transition outline-none focus:ring-2"
        />
        <Button
          type="submit"
          off={busy}
          class="bg-aqua text-deep hover:bg-ink rounded-full px-6 py-3 font-semibold transition off:opacity-60"
        >
          {busy ? 'Connecting…' : 'Connect'}
        </Button>
      </div>
      <p
        id="connect-hint"
        class={`text-[13px] ${problem ? 'text-iris' : 'text-faint'}`}
        role={problem ? 'alert' : undefined}
      >
        {problem ??
          (domain
            ? domain.www
              ? `We will connect ${domain.name} and send ${domain.www} to it.`
              : `We will connect ${domain.name}.`
            : 'A domain like myshow.fm, or a subdomain like podcast.mysite.com.')}
      </p>
    </form>
  );
}
