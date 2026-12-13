/** @jsxImportSource preact */
import { useState } from 'preact/hooks';

import { parseDomain } from '../../lib/domain-name';
import { ApiError, type DomainsApi, type DomainView } from './api';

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
  const parsed = value.trim() ? parseDomain(value, sitesDomain) : null;

  const submit = async (event: Event) => {
    event.preventDefault();
    const result = parseDomain(value, sitesDomain);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      onConnected(await api.connect(result.domain.name));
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
        <button
          type="submit"
          disabled={busy}
          class="bg-aqua text-deep hover:bg-ink rounded-full px-6 py-3 font-semibold transition disabled:opacity-60"
        >
          {busy ? 'Connecting…' : 'Connect'}
        </button>
      </div>
      <p
        id="connect-hint"
        class={`text-[13px] ${problem ? 'text-iris' : 'text-faint'}`}
        role={problem ? 'alert' : undefined}
      >
        {problem ??
          (parsed?.ok
            ? parsed.domain.www
              ? `We will connect ${parsed.domain.name} and send ${parsed.domain.www} to it.`
              : `We will connect ${parsed.domain.name}.`
            : 'A domain like myshow.fm, or a subdomain like podcast.mysite.com.')}
      </p>
    </form>
  );
}
