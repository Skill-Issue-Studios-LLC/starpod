import type { ShowSettings } from '../../server/model';
import FeedAddress, { type FeedAddressProps } from './FeedAddress';
import { FeedOrigin, Field, inputClass, Section } from './ui';

export type Update = (change: (draft: ShowSettings) => ShowSettings) => void;

const TAGLINE_MAX = 120;

export default function ShowSection(
  props: { fromFeed: ShowSettings; update: Update } & FeedAddressProps
) {
  const { draft, fromFeed, update } = props;
  return (
    <Section id="show" title="Show" lede="What listeners read first: under your show’s name and in search results.">
      <Field
        label="Tagline"
        hint={`One line. ${draft.blurb.length}/${TAGLINE_MAX}`}
        error={draft.blurb.trim() ? null : 'Add a tagline. It sits under your show’s name.'}
        aside={
          <FeedOrigin
            fromFeed={draft.blurb === fromFeed.blurb}
            onReset={() => update((d) => ({ ...d, blurb: fromFeed.blurb }))}
          />
        }
      >
        {(control) => (
          <input
            id={control.id}
            aria-describedby={control.describedBy}
            aria-invalid={control.invalid}
            maxLength={TAGLINE_MAX}
            value={draft.blurb}
            onInput={(event) => {
              const blurb = event.currentTarget.value;
              update((d) => ({ ...d, blurb }));
            }}
            class={inputClass}
          />
        )}
      </Field>
      <Field
        label="Description"
        hint="Two to four sentences. Shown on your About page and when someone shares your site."
        error={draft.description.trim() ? null : 'Add a description.'}
        aside={
          <FeedOrigin
            fromFeed={draft.description === fromFeed.description}
            onReset={() => update((d) => ({ ...d, description: fromFeed.description }))}
          />
        }
      >
        {(control) => (
          <textarea
            id={control.id}
            aria-describedby={control.describedBy}
            aria-invalid={control.invalid}
            rows={5}
            value={draft.description}
            onInput={(event) => {
              const description = event.currentTarget.value;
              update((d) => ({ ...d, description }));
            }}
            class={`${inputClass} field-sizing-content min-h-28 resize-y leading-relaxed`}
          />
        )}
      </Field>
      <FeedAddress {...props} />
    </Section>
  );
}
