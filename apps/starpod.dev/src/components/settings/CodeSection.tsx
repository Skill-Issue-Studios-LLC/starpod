// For staff: a repo whose src/ and public/ go over the show's site.
import { useState } from 'preact/hooks';

import type { SiteCode } from '../../server/model';
import { Field, inputClass, quietButton, Section } from './ui';

const NEXT_BUILD = 'A published site picks this up within the hour, or when you publish.';

export default function CodeSection(props: { showId: string; code: SiteCode | null }) {
  const [saved, setSaved] = useState(props.code);
  const [repo, setRepo] = useState(props.code?.repo ?? '');
  const [branch, setBranch] = useState(props.code?.branch ?? 'main');
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ problem: boolean; text: string } | null>(null);

  const send = async (init: RequestInit) => {
    setBusy(true);
    setNote(null);
    try {
      const response = await fetch(`/api/shows/${encodeURIComponent(props.showId)}/code`, init);
      const body = response.status === 204 ? null : ((await response.json().catch(() => null)) as { code: SiteCode; sha: string; error?: string } | null);
      if (!response.ok || (response.status !== 204 && !body)) {
        throw new Error(body?.error ?? 'Something went wrong on our side. Try again in a moment.');
      }
      setSaved(body?.code ?? null);
      setRepo(body?.code.repo ?? '');
      setBranch(body?.code.branch ?? 'main');
      setNote({
        problem: false,
        text: body ? `Connected at commit ${body.sha.slice(0, 7)}. ${NEXT_BUILD}` : `Disconnected. ${NEXT_BUILD}`
      });
    } catch (error) {
      setNote({ problem: true, text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  };

  const unchanged = saved?.repo === repo.trim() && saved.branch === branch.trim();
  return (
    <Section
      id="code"
      title="Code"
      lede="Only staff see this. The repo’s src/ and public/ go over this site, and each new commit rebuilds it. Its code runs in our Vercel team, so connect only repos you trust."
    >
      <form
        class="space-y-5"
        onSubmit={(event) => {
          event.preventDefault();
          void send({
            method: 'PUT',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ repo, branch })
          });
        }}
      >
        <div class="grid gap-5 sm:grid-cols-[2fr_1fr]">
          <Field label="GitHub repo" hint="A public one, as owner/name.">
            {({ id, describedBy }) => (
              <input
                id={id}
                aria-describedby={describedBy}
                class={inputClass}
                required
                autocomplete="off"
                spellcheck={false}
                readOnly={busy}
                placeholder="owner/name"
                value={repo}
                onInput={(event) => setRepo(event.currentTarget.value)}
              />
            )}
          </Field>
          <Field label="Branch">
            {({ id }) => (
              <input
                id={id}
                class={inputClass}
                required
                autocomplete="off"
                spellcheck={false}
                readOnly={busy}
                value={branch}
                onInput={(event) => setBranch(event.currentTarget.value)}
              />
            )}
          </Field>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <button type="submit" class={quietButton} disabled={busy || unchanged || !repo.trim() || !branch.trim()}>
            {saved ? 'Save' : 'Connect'}
          </button>
          {saved && (
            <button type="button" class={quietButton} disabled={busy} onClick={() => send({ method: 'DELETE' })}>
              Disconnect
            </button>
          )}
        </div>
        <p class={`text-[14px] ${note?.problem ? 'text-iris' : 'text-muted'}`} role="status">
          {note?.text}
        </p>
      </form>
    </Section>
  );
}
