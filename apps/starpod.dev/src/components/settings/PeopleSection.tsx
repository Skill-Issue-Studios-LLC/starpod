// Everyone on the show, hosts first, each a link to their own page. The
// order of current hosts is their order on the site.
import { useEffect, useId, useMemo, useRef, useState } from 'preact/hooks';

import { type Person, personId } from '../../server/cast';
import { castFileOf } from '../../server/site/cast-file';
import type { NamedGuest } from '../../lib/guest-suggestions';
import type { EpisodeOption } from './episodes';
import GuestSuggestions from './GuestSuggestions';
import { Avatar } from './Photo';
import type { Update } from './ShowSection';
import { inputClass, quietButton, Section } from './ui';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

type Counts = { host: number; guest: number };

/** How many episodes each person hosted and guested on, as the published site counts them. */
function countsOf(people: readonly Person[], episodes: readonly EpisodeOption[]) {
  const counts = new Map<string, Counts>();
  for (const { personId, isHost } of castFileOf(people, [], episodes).appearances) {
    const count = counts.get(personId) ?? { host: 0, guest: 0 };
    count[isHost ? 'host' : 'guest']++;
    counts.set(personId, count);
  }
  return counts;
}

function summary(person: Person, { host: hosted, guest }: Counts = { host: 0, guest: 0 }) {
  const current = person.hosting && person.hosting.until === undefined;
  const parts = [
    current ? 'Hosts now' : hosted && `Hosted ${plural(hosted, 'episode')}`,
    current && hosted && plural(hosted, 'episode'),
    guest && `guest on ${guest}`
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Not on an episode yet';
}

/** A name, then Add: the new entry opens on its own page. */
export function AddByName(props: { label: string; onAdd: (name: string) => void }) {
  const [name, setName] = useState('');
  const id = useId();
  return (
    <form
      class="flex flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) props.onAdd(name.trim());
        setName('');
      }}
    >
      <div class="min-w-48 flex-1 space-y-2">
        <label for={id} class="text-[15px] font-medium text-soft">
          {props.label}
        </label>
        <input id={id} value={name} onInput={(event) => setName(event.currentTarget.value)} placeholder="Name" class={inputClass} />
      </div>
      <button type="submit" class={quietButton} disabled={!name.trim()}>
        Add
      </button>
    </form>
  );
}

export default function PeopleSection(props: {
  base: string;
  people: Person[];
  episodes: readonly EpisodeOption[];
  guests: readonly NamedGuest[];
  notGuests?: readonly string[];
  update: Update;
  open: (path: string) => void;
}) {
  const counts = useMemo(() => countsOf(props.people, props.episodes), [props.people, props.episodes]);
  const isCurrent = (p: Person) => Boolean(p.hosting && p.hosting.until === undefined);
  const ordered = [...props.people.filter(isCurrent), ...props.people.filter((p) => !isCurrent(p))];
  const hosts = ordered.filter(isCurrent);

  // Who was moved last, so that after the list redraws the same button keeps
  // focus (or its neighbor, when the move disabled it) and the new place is
  // said out loud.
  const [moved, setMoved] = useState<{ id: string; by: number } | null>(null);
  const [said, setSaid] = useState('');
  const arrows = useRef(new Map<string, HTMLButtonElement | null>());
  useEffect(() => {
    if (!moved) return;
    const at = hosts.findIndex((p) => p.id === moved.id);
    if (at >= 0) setSaid(`${hosts[at].name || 'Unnamed'} moved to ${at + 1} of ${hosts.length}`);
    const same = arrows.current.get(`${moved.id}:${moved.by}`);
    (same && !same.disabled ? same : arrows.current.get(`${moved.id}:${-moved.by}`))?.focus();
    setMoved(null);
  }, [moved]);

  const move = (person: Person, by: number) => {
    setMoved({ id: person.id, by });
    props.update((d) => {
      const current = d.people.filter(isCurrent);
      const at = current.findIndex((p) => p.id === person.id);
      const swap = current[at + by];
      if (!swap) return d;
      return {
        ...d,
        people: d.people.map((p) => (p.id === person.id ? swap : p.id === swap.id ? person : p))
      };
    });
  };

  return (
    <Section
      id="people"
      title="People"
      lede="Your hosts, past and present, and your guests. Each episode shows who was on it; one nobody is listed for shows your current hosts."
    >
      <ul class="divide-y divide-hair rounded-2xl bg-panel/60 ring-1 ring-hair">
        {ordered.map((person) => {
          const hostIndex = hosts.indexOf(person);
          return (
            <li key={person.id} class="flex items-center gap-3 px-4 py-3">
              <Avatar src={person.photo} name={person.name} />
              <a
                href={`${props.base}/people/${person.id}`}
                onClick={(event) => {
                  event.preventDefault();
                  props.open(`people/${person.id}`);
                }}
                class="group min-w-0 flex-1"
              >
                <span class="block truncate text-[15px] font-medium text-ink group-hover:text-aqua">
                  {person.name || 'Unnamed'}
                </span>
                <span class="block truncate text-[14px] text-muted">{summary(person, counts.get(person.id))}</span>
              </a>
              {hostIndex >= 0 && hosts.length > 1 && (
                <span class="flex shrink-0 gap-1">
                  <button
                    type="button"
                    ref={(el) => void arrows.current.set(`${person.id}:-1`, el)}
                    class="rounded-full px-2 py-1 text-[13px] text-muted hover:bg-raised hover:text-ink disabled:opacity-40"
                    disabled={hostIndex === 0}
                    aria-label={`Move ${person.name || 'Unnamed'} up`}
                    onClick={() => move(person, -1)}
                  >
                    Up
                  </button>
                  <button
                    type="button"
                    ref={(el) => void arrows.current.set(`${person.id}:1`, el)}
                    class="rounded-full px-2 py-1 text-[13px] text-muted hover:bg-raised hover:text-ink disabled:opacity-40"
                    disabled={hostIndex === hosts.length - 1}
                    aria-label={`Move ${person.name || 'Unnamed'} down`}
                    onClick={() => move(person, 1)}
                  >
                    Down
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <GuestSuggestions
        guests={props.guests}
        people={props.people}
        notGuests={props.notGuests}
        episodes={props.episodes}
        update={props.update}
        say={setSaid}
      />
      <AddByName
        label="Add a person"
        onAdd={(name) => {
          const id = personId(name, new Set(props.people.map((p) => p.id)));
          props.update((d) => ({ ...d, people: [...d.people, { id, name, bio: '', photo: null, exceptions: {} }] }));
          props.open(`people/${id}`);
        }}
      />
      <p role="status" class="sr-only">
        {said}
      </p>
    </Section>
  );
}
