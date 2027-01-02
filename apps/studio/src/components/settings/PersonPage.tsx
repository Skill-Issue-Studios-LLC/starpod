// One person: who they are, when they host, and every episode they are on.
// Hosting is a run of episodes; the two lists below it show the run with
// its exceptions applied, and editing them stores only the exceptions.
import { useMemo, useState } from 'preact/hooks';

import { urlProblem } from '../../lib/fields';
import { type EpisodeId, type Person, type Role, withHosting, withRole } from '../../server/cast';
import { castFileOf } from '../../server/site/cast-file';
import { EpisodeList, type EpisodeOption, EpisodeSelect } from './episodes';
import Photo from './Photo';
import type { Update } from './ShowSection';
import { Field, inputClass, quietButton, Toggle } from './ui';

type LinkKey = 'website' | 'twitter' | 'github';

const LINKS: Array<{ key: LinkKey; label: string; example: string }> = [
  { key: 'website', label: 'Website', example: 'https://yoursite.com' },
  { key: 'twitter', label: 'X', example: 'https://x.com/you' },
  { key: 'github', label: 'GitHub', example: 'https://github.com/you' }
];

export default function PersonPage(props: {
  showId: string;
  person: Person;
  /** Everyone, so feed tags resolve as publication resolves them. */
  people: readonly Person[];
  episodes: readonly EpisodeOption[];
  update: Update;
  onRemoved: () => void;
}) {
  const { person, people, episodes } = props;
  const [touched, setTouched] = useState<Set<string>>(new Set());
  const touch = (field: string) => setTouched((fields) => new Set(fields).add(field));
  const ids = useMemo(() => episodes.map((episode) => episode.id), [episodes]);

  const change = (next: (person: Person) => Person) =>
    props.update((d) => ({ ...d, people: d.people.map((p) => (p.id === person.id ? next(p) : p)) }));
  const set = (fields: Partial<Person>) => change((p) => ({ ...p, ...fields }));
  const setRole = (changed: EpisodeId[], role: Role | null) =>
    change((p) => withRole(p, ids, changed, role));

  // As publication works it out: an episode's own feed tags count where nothing here decides it.
  const roles = useMemo(
    () =>
      new Map(
        castFileOf(people, [], episodes)
          .appearances.filter((a) => a.personId === person.id)
          .map((a): [EpisodeId, Role] => [a.episode, a.isHost ? 'host' : 'guest'])
      ),
    [people, person.id, episodes]
  );
  const having = (role: Role) => new Set(ids.filter((id) => roles.get(id) === role));
  const hosting = person.hosting;

  return (
    <div class="space-y-10 py-8">
      <section aria-label="About them" class="flex flex-col gap-6 sm:flex-row">
        <Photo showId={props.showId} src={person.photo} name={person.name} noun="photo" onChange={(photo) => set({ photo })} />
        <div class="min-w-0 flex-1 space-y-4">
          <Field label="Name" error={touched.has('name') && !person.name.trim() ? 'Add a name.' : null}>
            {(control) => (
              <input
                id={control.id}
                aria-describedby={control.describedBy}
                aria-invalid={control.invalid}
                value={person.name}
                onInput={(event) => set({ name: event.currentTarget.value })}
                onBlur={() => touch('name')}
                class={inputClass}
              />
            )}
          </Field>
          <Field label="Bio" hint="A sentence or two, for their page on your site. Hosts’ also show on your About page.">
            {(control) => (
              <textarea
                id={control.id}
                aria-describedby={control.describedBy}
                rows={2}
                value={person.bio}
                onInput={(event) => set({ bio: event.currentTarget.value })}
                class={`${inputClass} field-sizing-content min-h-20 resize-y`}
              />
            )}
          </Field>
          {LINKS.map(({ key, label, example }) => (
            <Field key={key} label={label} error={touched.has(key) ? urlProblem(person[key]) : null}>
              {(control) => (
                <input
                  id={control.id}
                  type="url"
                  spellcheck={false}
                  aria-describedby={control.describedBy}
                  aria-invalid={control.invalid}
                  placeholder={example}
                  value={person[key] ?? ''}
                  onInput={(event) => set({ [key]: event.currentTarget.value.trim() || undefined })}
                  onBlur={() => touch(key)}
                  class={`${inputClass} font-mono text-[13px]`}
                />
              )}
            </Field>
          ))}
        </div>
      </section>

      {/* Under the person's own heading, so a level below it. */}
      <section aria-labelledby="hosting-title" class="space-y-5 border-t border-hair pt-8">
        <h3 id="hosting-title" class="display text-xl">
          Hosting
        </h3>
        <Toggle
          label="Hosts a run of episodes"
          description="A host is on every episode in their run unless you take them off one below. Leave the end open while they still host."
          checked={Boolean(hosting)}
          onChange={(on) => change((p) => withHosting(p, ids, on ? {} : undefined))}
        />
        {hosting && episodes.length > 0 && (
          <div class="flex flex-col gap-4 sm:flex-row">
            <EpisodeSelect
              label="From"
              none="The first episode"
              episodes={episodes}
              value={hosting.from}
              onChange={(from) => change((p) => withHosting(p, ids, { ...p.hosting, from }))}
            />
            <EpisodeSelect
              label="Until"
              none="Still hosting"
              episodes={episodes}
              value={hosting.until}
              onChange={(until) => change((p) => withHosting(p, ids, { ...p.hosting, until }))}
            />
          </div>
        )}
      </section>

      {episodes.length > 0 ? (
        <section aria-label="Episodes" class="space-y-8 border-t border-hair pt-8">
          <EpisodeList
            label="Hosted"
            episodes={episodes}
            chosen={having('host')}
            onChange={(changed, on) => setRole(changed, on ? 'host' : null)}
            empty="No episodes. Add one they guest-hosted, or give them a hosting run."
            note={(id) => (person.exceptions[id] === 'host' ? 'Guest host' : undefined)}
          />
          <EpisodeList
            label="Guest on"
            episodes={episodes}
            chosen={having('guest')}
            onChange={(changed, on) => setRole(changed, on ? 'guest' : null)}
            empty="No episodes yet."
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
            props.update((d) => ({ ...d, people: d.people.filter((p) => p.id !== person.id) }));
            props.onRemoved();
          }}
        >
          Remove {person.name || 'this person'} from the show
        </button>
      </div>
    </div>
  );
}
