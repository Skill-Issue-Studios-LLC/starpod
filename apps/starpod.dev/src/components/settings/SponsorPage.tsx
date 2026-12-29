// One sponsor: its name, link and logo, and the episodes it presents.
import { useState } from 'preact/hooks';

import { urlProblem } from '../../lib/fields';
import { type Sponsor, sponsorLinkOn, withSponsored, withSponsorLink } from '../../server/cast';
import { EpisodeList, type EpisodeOption } from './episodes';
import Photo from './Photo';
import type { Update } from './ShowSection';
import { Field, inputClass, quietButton } from './ui';

export default function SponsorPage(props: {
  showId: string;
  sponsor: Sponsor;
  episodes: readonly EpisodeOption[];
  update: Update;
  onRemoved: () => void;
}) {
  const { sponsor, episodes } = props;
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const touch = (field: string) => setTouched((fields) => new Set(fields).add(field));
  const change = (next: (sponsor: Sponsor) => Sponsor) =>
    props.update((d) => ({ ...d, sponsors: d.sponsors.map((s) => (s.id === sponsor.id ? next(s) : s)) }));
  const urlError = !sponsor.url.trim() ? 'Add the link listeners should visit.' : urlProblem(sponsor.url);

  return (
    <div class="space-y-10 py-8">
      <section aria-label="About the sponsor" class="flex flex-col gap-6 sm:flex-row">
        <Photo
          showId={props.showId}
          src={sponsor.logo}
          name={sponsor.name}
          noun="logo"
          onChange={(logo) => change((s) => ({ ...s, logo }))}
        />
        <div class="min-w-0 flex-1 space-y-4">
          <Field label="Name" error={touched.has('name') && !sponsor.name.trim() ? 'Add a name.' : null}>
            {(control) => (
              <input
                id={control.id}
                aria-describedby={control.describedBy}
                aria-invalid={control.invalid}
                value={sponsor.name}
                onInput={(event) => change((s) => ({ ...s, name: event.currentTarget.value }))}
                onBlur={() => touch('name')}
                class={inputClass}
              />
            )}
          </Field>
          <Field label="Link" hint="Where listeners go, such as your offer page." error={touched.has('url') ? urlError : null}>
            {(control) => (
              <input
                id={control.id}
                type="url"
                spellcheck={false}
                aria-describedby={control.describedBy}
                aria-invalid={control.invalid}
                placeholder="https://sponsor.com/yourshow"
                value={sponsor.url}
                onInput={(event) => change((s) => ({ ...s, url: event.currentTarget.value.trim() }))}
                onBlur={() => touch('url')}
                class={`${inputClass} font-mono text-[13px]`}
              />
            )}
          </Field>
        </div>
      </section>

      {episodes.length > 0 ? (
        <section aria-label="Episodes" class="border-t border-hair pt-8">
          <EpisodeList
            label="Presents"
            episodes={episodes}
            chosen={new Set(sponsor.episodes)}
            onChange={(ids, on) => change((s) => ids.reduce((next, id) => withSponsored(next, id, on), s))}
            empty="No episodes yet. Find the ones they sponsored below."
            link={{
              of: (id) => sponsorLinkOn(sponsor, id),
              usual: sponsor.url,
              onChange: (id, url) => change((s) => withSponsorLink(s, id, url))
            }}
          />
        </section>
      ) : (
        <p class="border-t border-hair pt-8 text-[15px] text-muted">
          We could not read your feed’s episodes just now, so they cannot be picked. Reload in a minute.
        </p>
      )}

      <div class="border-t border-hair pt-6">
        <button
          type="button"
          class={`${quietButton} hover:text-iris hover:ring-iris`}
          onClick={() => {
            props.update((d) => ({ ...d, sponsors: d.sponsors.filter((s) => s.id !== sponsor.id) }));
            props.onRemoved();
          }}
        >
          Remove {sponsor.name || 'this sponsor'}
        </button>
      </div>
    </div>
  );
}
