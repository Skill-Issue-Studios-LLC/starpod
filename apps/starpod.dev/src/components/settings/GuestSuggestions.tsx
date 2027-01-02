// The guests the feed names who aren't on the show, a few at a time. The
// owner says of each whether they were one; both answers are saved with the
// draft, and neither publishes anything.
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks';
import { sameName } from 'starpod/src/lib/cast.ts';

import type { NamedGuest } from '../../lib/guest-suggestions';
import { type Person, personId, withRole } from '../../server/cast';
import { episodeName, type EpisodeOption } from './episodes';
import type { Update } from './ShowSection';
import { quietButton, textButton } from './ui';

const SHOWN = 5;
const EPISODES_SHOWN = 2;

function NamedOn(props: { guest: NamedGuest; episodes: ReadonlyMap<string, EpisodeOption> }) {
  const lines = props.guest.episodes.flatMap(({ id, words }) => {
    const episode = props.episodes.get(id);
    return episode
      ? [
          <li key={id} class="text-[14px] wrap-break-word text-muted">
            <span class="text-soft">{episodeName(episode)}</span>
            {words && <span class="block">“{words}”</span>}
          </li>
        ]
      : [];
  });
  const more = lines.length - EPISODES_SHOWN;
  return (
    <>
      <ul class="mt-1 space-y-1.5">{lines.slice(0, EPISODES_SHOWN)}</ul>
      {more > 0 && (
        <details class="mt-1.5">
          <summary class={`${textButton} cursor-pointer`}>
            {more} more {more === 1 ? 'episode' : 'episodes'}
          </summary>
          <ul class="mt-1.5 space-y-1.5">{lines.slice(EPISODES_SHOWN)}</ul>
        </details>
      )}
    </>
  );
}

export default function GuestSuggestions(props: {
  guests: readonly NamedGuest[];
  people: readonly Person[];
  notGuests?: readonly string[];
  episodes: readonly EpisodeOption[];
  update: Update;
  /** Says what happened to a screen reader. */
  say: (text: string) => void;
}) {
  const { people, notGuests = [], episodes } = props;
  const byId = useMemo(() => new Map(episodes.map((episode) => [episode.id, episode])), [episodes]);
  /** The people added here, by the name suggested: the owner may since have given them another. */
  const [added, setAdded] = useState<ReadonlyMap<string, string>>(new Map());
  const open = useMemo(() => {
    const settled = [...people.map(({ name }) => name), ...notGuests];
    const ids = new Set(people.map(({ id }) => id));
    return props.guests.filter(
      ({ name }) => !ids.has(added.get(name) ?? '') && !settled.some((other) => sameName(other, name))
    );
  }, [props.guests, people, notGuests, added]);
  const shown = open.slice(0, SHOWN);

  // An answered row leaves, and focus with it: on to the one that took its
  // place, so its name is read before its buttons, or to the section's title.
  // It moves as the row leaves: any later and a quick next answer loses it.
  const answered = useRef<number | null>(null);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (answered.current === null) return;
    const rows = list.current?.children;
    const next = rows?.[Math.min(answered.current, rows.length - 1)] ?? document.getElementById('people-title');
    (next as HTMLElement | null)?.focus();
    answered.current = null;
  });

  /** The second click of a double click would answer for the next row, now under the pointer. */
  const answer = (index: number, how: () => void) => (event: MouseEvent) => {
    if (event.detail > 1) return;
    answered.current = index;
    how();
  };
  const add = ({ name, episodes: named }: NamedGuest) => {
    const id = personId(name, new Set(people.map((p) => p.id)));
    const person: Person = { id, name, bio: '', photo: null, exceptions: {} };
    const on = named.map((episode) => episode.id);
    props.update((d) => ({ ...d, people: [...d.people, withRole(person, [...byId.keys()], on, 'guest')] }));
    setAdded((before) => new Map(before).set(name, id));
    props.say(`${name} added as a guest on ${named.length} ${named.length === 1 ? 'episode' : 'episodes'}`);
  };
  const dismiss = ({ name }: NamedGuest) => {
    props.update((d) => ({ ...d, notGuests: [...(d.notGuests ?? []), name] }));
    props.say(`${name} won’t be suggested again`);
  };

  if (!shown.length) return null;
  return (
    <div role="group" aria-labelledby="suggested-guests" class="space-y-3">
      <div>
        <div class="flex items-baseline justify-between gap-3">
          <h3 id="suggested-guests" class="text-[15px] font-medium text-soft">
            Were these your guests?
          </h3>
          {open.length > SHOWN && (
            <span class="shrink-0 text-[14px] text-muted tabular-nums">
              {SHOWN} of {open.length}
            </span>
          )}
        </div>
        <p class="mt-0.5 text-[14px] text-muted">Your episodes’ titles and show notes name them. Add the ones who were on.</p>
      </div>
      <ul ref={list} class="divide-y divide-hair rounded-2xl ring-1 ring-hair">
        {shown.map((guest, index) => (
          <li
            key={guest.name}
            tabIndex={-1}
            class="flex flex-wrap items-start gap-x-4 gap-y-3 py-3 pr-2.5 pl-4 focus-visible:-outline-offset-2 first:rounded-t-2xl last:rounded-b-2xl"
          >
            <div class="min-w-0 flex-1 basis-64">
              <p class="text-[15px] font-medium wrap-break-word text-ink">{guest.name}</p>
              <NamedOn guest={guest} episodes={byId} />
            </div>
            <div class="flex shrink-0 gap-2">
              <button type="button" class={quietButton} aria-label={`Add ${guest.name}`} onClick={answer(index, () => add(guest))}>
                Add
              </button>
              <button
                type="button"
                class={quietButton}
                aria-label={`Not a guest: ${guest.name}`}
                onClick={answer(index, () => dismiss(guest))}
              >
                Not a guest
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
