// Hosts: filled from the feed's podcast:person tags, each with a photo
// shown whole, a bio and links. Order here is the order on the site.
import { useId, useState } from 'preact/hooks';

import { urlProblem } from '../../lib/fields';
import type { ShowSettings } from '../../server/model';
import type { Update } from './ShowSection';
import { FeedIcon, Field, inputClass, Pill, quietButton, Section, Spinner, textButton } from './ui';

type Host = ShowSettings['hosts'][number];
type LinkKey = 'website' | 'twitter' | 'github';

const LINKS: Array<{ key: LinkKey; label: string; example: string }> = [
  { key: 'website', label: 'Website', example: 'https://yoursite.com' },
  { key: 'twitter', label: 'X', example: 'https://x.com/you' },
  { key: 'github', label: 'GitHub', example: 'https://github.com/you' }
];

const isPhoto = (img: string) => /^(https?:|data:)/.test(img);
const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join('') || '?';

function Photo(props: { showId: string; host: Host; onPhoto: (url: string) => void }) {
  const [state, setState] = useState<{ uploading: boolean; error?: string }>({ uploading: false });
  const inputId = useId();

  async function upload(file: File) {
    setState({ uploading: true });
    const form = new FormData();
    form.set('photo', file);
    const response = await fetch(`/api/shows/${props.showId}/photo`, { method: 'POST', body: form }).catch(() => null);
    const body = (await response?.json().catch(() => ({}))) as { url?: string; error?: string } | undefined;
    if (response?.ok && body?.url) {
      props.onPhoto(body.url);
      setState({ uploading: false });
    } else {
      setState({ uploading: false, error: body?.error ?? 'The upload failed. Try again.' });
    }
  }

  return (
    <div class="flex w-28 shrink-0 flex-col items-center gap-2">
      <div class="relative grid size-28 place-items-center overflow-hidden rounded-2xl bg-panel ring-1 ring-hair-strong">
        {isPhoto(props.host.img) ? (
          <img src={props.host.img} alt={`Photo of ${props.host.name}`} class="size-full object-contain" />
        ) : (
          <span class="font-display text-3xl text-muted" aria-hidden="true">
            {initials(props.host.name)}
          </span>
        )}
        {state.uploading && (
          <span class="absolute inset-0 grid place-items-center bg-deep/70">
            <Spinner />
          </span>
        )}
      </div>
      <label for={inputId} class={`${textButton} cursor-pointer has-focus-visible:outline-2`}>
        {isPhoto(props.host.img) ? 'Change photo' : 'Add photo'}
        <input
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          class="sr-only"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            if (file) upload(file);
            event.currentTarget.value = '';
          }}
        />
      </label>
      {state.error && <p class="text-center text-[13px] text-iris" role="alert">{state.error}</p>}
    </div>
  );
}

export default function PeopleSection(props: {
  showId: string;
  draft: ShowSettings;
  fromFeed: ShowSettings;
  update: Update;
}) {
  const { draft, fromFeed, update } = props;
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const touch = (field: string) => setTouched((fields) => new Set(fields).add(field));

  const setHost = (index: number, change: Partial<Host>) =>
    update((d) => ({ ...d, hosts: d.hosts.map((host, i) => (i === index ? { ...host, ...change } : host)) }));
  const move = (index: number, by: number) =>
    update((d) => {
      const hosts = [...d.hosts];
      const [host] = hosts.splice(index, 1);
      hosts.splice(index + by, 0, host);
      return { ...d, hosts };
    });
  const feedNames = new Set(fromFeed.hosts.map((host) => host.name));
  const missing = fromFeed.hosts.filter((host) => !draft.hosts.some((h) => h.name === host.name));

  return (
    <Section id="people" title="People" lede="Who hosts the show. They appear on your About page and beside every episode.">
      <ol class="space-y-5">
        {draft.hosts.map((host, index) => (
          <li key={index} class="rounded-2xl bg-panel/60 p-5 ring-1 ring-hair" aria-label={host.name || `Host ${index + 1}`}>
            <div class="flex flex-col gap-5 sm:flex-row">
              <Photo showId={props.showId} host={host} onPhoto={(img) => setHost(index, { img })} />
              <div class="min-w-0 flex-1 space-y-4">
                <Field
                  label="Name"
                  error={touched.has(`${index}.name`) && !host.name.trim() ? 'Add a name.' : null}
                  aside={feedNames.has(host.name) && host.name ? <Pill><FeedIcon /> From your feed</Pill> : undefined}
                >
                  {(control) => (
                    <input
                      id={control.id}
                      aria-describedby={control.describedBy}
                      aria-invalid={control.invalid}
                      value={host.name}
                      onInput={(event) => setHost(index, { name: event.currentTarget.value })}
                      onBlur={() => touch(`${index}.name`)}
                      class={inputClass}
                    />
                  )}
                </Field>
                <Field label="Bio" hint="A sentence or two.">
                  {(control) => (
                    <textarea
                      id={control.id}
                      aria-describedby={control.describedBy}
                      rows={2}
                      value={host.bio}
                      onInput={(event) => setHost(index, { bio: event.currentTarget.value })}
                      class={`${inputClass} field-sizing-content min-h-20 resize-y`}
                    />
                  )}
                </Field>
                <div class="grid gap-4">
                  {LINKS.map(({ key, label, example }) => (
                    <Field key={key} label={label} error={touched.has(`${index}.${key}`) ? urlProblem(host[key]) : null}>
                      {(control) => (
                        <input
                          id={control.id}
                          type="url"
                          spellcheck={false}
                          aria-describedby={control.describedBy}
                          aria-invalid={control.invalid}
                          placeholder={example}
                          value={host[key] ?? ''}
                          onInput={(event) => setHost(index, { [key]: event.currentTarget.value.trim() || undefined })}
                          onBlur={() => touch(`${index}.${key}`)}
                          class={`${inputClass} font-mono text-[13px]`}
                        />
                      )}
                    </Field>
                  ))}
                </div>
              </div>
            </div>
            <div class="mt-4 flex flex-wrap justify-end gap-2 border-t border-hair pt-4">
              <button type="button" class={quietButton} disabled={index === 0} onClick={() => move(index, -1)}>
                Move up
              </button>
              <button type="button" class={quietButton} disabled={index === draft.hosts.length - 1} onClick={() => move(index, 1)}>
                Move down
              </button>
              <button
                type="button"
                class={`${quietButton} hover:text-iris hover:ring-iris`}
                onClick={() => update((d) => ({ ...d, hosts: d.hosts.filter((_, i) => i !== index) }))}
              >
                Remove {host.name || 'host'}
              </button>
            </div>
          </li>
        ))}
      </ol>
      <div class="flex flex-wrap items-center gap-3">
        <button
          type="button"
          class={quietButton}
          onClick={() => update((d) => ({ ...d, hosts: [...d.hosts, { name: '', bio: '', img: '' }] }))}
        >
          Add a host
        </button>
        {missing.map((host) => (
          <button
            key={host.name}
            type="button"
            class={quietButton}
            onClick={() => update((d) => ({ ...d, hosts: [...d.hosts, host] }))}
          >
            Add {host.name} back
          </button>
        ))}
      </div>
    </Section>
  );
}
