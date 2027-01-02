// A picture you upload: a person's photo or a sponsor's logo, shown whole.
import { useEffect, useId, useRef, useState } from 'preact/hooks';

import { errorOf } from '../../lib/api-error';
import { tooLarge, type ImageKind } from '../../server/images';
import { Spinner, textButton } from './ui';

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase())
    .join('') || '?';

const isPicture = (src: string | null) => Boolean(src && /^(https?:|data:)/.test(src));

export function Avatar(props: { src: string | null; name: string; class?: string }) {
  return (
    <span
      class={`grid shrink-0 place-items-center overflow-hidden bg-panel ring-1 ring-hair-strong ${props.class ?? 'size-11 rounded-full'}`}
    >
      {isPicture(props.src) ? (
        <img src={props.src!} alt="" class="size-full object-contain" />
      ) : (
        <span class="font-display text-[15px] text-muted" aria-hidden="true">
          {initials(props.name)}
        </span>
      )}
    </span>
  );
}

export default function Photo(props: {
  showId: string;
  src: string | null;
  name: string;
  noun: ImageKind;
  onChange: (url: string) => void;
}) {
  const [state, setState] = useState<{ uploading: boolean; error?: string; added?: string }>({ uploading: false });
  const inputId = useId();
  // Leaving the page cancels an upload, so it cannot land over a picture chosen after coming back.
  const aborts = useRef(new AbortController());
  useEffect(() => () => aborts.current.abort(), []);

  async function upload(file: File) {
    const problem = tooLarge(props.noun, file.size);
    if (problem) return setState({ uploading: false, error: problem });
    setState({ uploading: true });
    const form = new FormData();
    form.set('photo', file);
    form.set('kind', props.noun);
    const { signal } = aborts.current;
    const response = await fetch(`/api/shows/${props.showId}/photo`, { method: 'POST', body: form, signal }).catch(
      () => null
    );
    const body = response?.ok ? ((await response.json().catch(() => null)) as { url: string } | null) : null;
    // Vercel's own 413 has no message.
    const error =
      response?.status === 413 ? tooLarge(props.noun, Infinity)! : await errorOf(response?.ok ? null : response);
    if (signal.aborted) return;
    if (body) {
      props.onChange(body.url);
      // The words are kept, so a later rename doesn't have them read out again.
      setState({ uploading: false, added: `${props.name ? `${props.name}’s` : 'The'} ${props.noun} is set` });
    } else {
      setState({ uploading: false, error });
    }
  }

  return (
    <div class="flex w-28 shrink-0 flex-col items-center gap-2">
      <div class="relative">
        <Avatar src={props.src} name={props.name} class="size-28 rounded-2xl" />
        {state.uploading && (
          <span class="absolute inset-0 grid place-items-center rounded-2xl bg-deep/70">
            <Spinner />
          </span>
        )}
      </div>
      <label for={inputId} class={`${textButton} cursor-pointer has-focus-visible:outline-2 has-aria-disabled:cursor-wait has-aria-disabled:opacity-60`}>
        {isPicture(props.src) ? `Change ${props.noun}` : `Add ${props.noun}`}
        <input
          id={inputId}
          type="file"
          accept={props.noun === 'logo' ? 'image/svg+xml,image/png' : 'image/jpeg,image/png,image/webp'}
          class="sr-only"
          // One upload at a time, so an earlier one cannot land over a later choice.
          // Not `disabled`, which would drop the focus to the page.
          aria-disabled={state.uploading}
          onClick={(event) => {
            if (state.uploading) event.preventDefault();
          }}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
              if (file && !state.uploading) void upload(file);
            event.currentTarget.value = '';
          }}
        />
      </label>
      {/* The spinner over the picture says nothing out loud. */}
      <p role="status" class="sr-only">
        {state.uploading ? `Sending the ${props.noun}…` : state.added}
      </p>
      {props.noun === 'logo' && !state.error && (
        <p class="text-center text-[13px] text-muted">Square SVG, or PNG</p>
      )}
      {state.error && (
        <p class="text-center text-[13px] text-iris" role="alert">
          {state.error}
        </p>
      )}
    </div>
  );
}
