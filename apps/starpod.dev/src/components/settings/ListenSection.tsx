// Where to listen. Apple comes from the feed, and Overcast follows Apple
// until you type your own.
import { useState } from 'preact/hooks';

import { overcastFor, urlProblem, withPlatform, type PlatformKey as Key } from '../../lib/fields';
import type { ShowSettings } from '../../server/model';
import type { Update } from './ShowSection';
import { Field, inputClass, Section } from './ui';

const PLATFORMS: Array<{ key: Key; name: string; example: string }> = [
  { key: 'apple', name: 'Apple Podcasts', example: 'https://podcasts.apple.com/us/podcast/your-show/id123456789' },
  { key: 'spotify', name: 'Spotify', example: 'https://open.spotify.com/show/…' },
  { key: 'youtube', name: 'YouTube', example: 'https://www.youtube.com/@yourshow' },
  { key: 'overcast', name: 'Overcast', example: 'https://overcast.fm/itunes123456789' },
  { key: 'pocketCasts', name: 'Pocket Casts', example: 'https://pca.st/…' }
];

export default function ListenSection(props: { draft: ShowSettings; fromFeed: ShowSettings; update: Update }) {
  const { draft, fromFeed, update } = props;
  // Problems show once you leave a field, not while you type.
  const [touched, setTouched] = useState<Set<Key>>(new Set());
  const { appleIdNumber } = draft.platforms;

  const hint = (key: Key) => {
    const value = draft.platforms[key];
    if (key === 'apple' && value && value === fromFeed.platforms.apple) {
      return 'We found your show on Apple Podcasts.';
    }
    if (key === 'overcast' && value && appleIdNumber && value === overcastFor(appleIdNumber)) {
      return 'Worked out from your Apple Podcasts link.';
    }
    return undefined;
  };

  return (
    <Section id="listen" title="Listen" lede="Buttons on every episode that open your show in each app. Leave out the ones you’re not on.">
      {PLATFORMS.map(({ key, name, example }) => {
        const value = draft.platforms[key] ?? '';
        return (
          <Field
            key={key}
            label={name}
            hint={hint(key)}
            error={touched.has(key) ? urlProblem(value) : null}
          >
            {(control) => (
              <input
                id={control.id}
                type="url"
                inputMode="url"
                spellcheck={false}
                aria-describedby={control.describedBy}
                aria-invalid={control.invalid}
                placeholder={example}
                value={value}
                onInput={(event) => {
                  const next = event.currentTarget.value.trim();
                  update((d) => withPlatform(d, key, next));
                }}
                onBlur={() => setTouched((keys) => new Set(keys).add(key))}
                class={`${inputClass} font-mono text-[14px]`}
              />
            )}
          </Field>
        );
      })}
    </Section>
  );
}
