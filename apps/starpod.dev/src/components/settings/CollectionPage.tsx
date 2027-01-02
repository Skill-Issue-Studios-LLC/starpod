// One collection: its name and intro, its episodes in the order they play,
// and the words that add new ones by themselves.
import { useMemo, useRef, useState } from 'preact/hooks';

import { addedByTitle, byDate, moved, withEpisodes, withoutEpisode } from '../../lib/collections';
import { matchProblem } from '../../lib/fields';
import type { ShowCollection } from '../../server/model';
import { EpisodeLine, episodeName, type EpisodeOption, EpisodeSearch } from './episodes';
import type { Update } from './ShowSection';
import { Field, inputClass, quietButton, textButton, Toggle } from './ui';

const smallButton =
  'shrink-0 rounded-full px-2.5 py-1 text-[13px] text-muted transition hover:bg-raised hover:text-ink disabled:opacity-40';

export default function CollectionPage(props: {
  collection: ShowCollection;
  /** Every episode, oldest first. */
  episodes: readonly EpisodeOption[];
  siteUrl: string;
  update: Update;
  onRemoved: () => void;
}) {
  const { collection, episodes } = props;
  const [touched, setTouched] = useState(false);
  // The ref is what a drop reads: a quick one can land before the state has drawn.
  const held = useRef<string | null>(null);
  const [dragged, setDragged] = useState<string | null>(null);
  const drag = (id: string | null) => {
    held.current = id;
    setDragged(id);
  };
  const change = (next: (collection: ShowCollection) => Partial<ShowCollection>) =>
    props.update((d) => ({
      ...d,
      collections: d.collections?.map((c) => (c.slug === collection.slug ? { ...c, ...next(c) } : c))
    }));

  const byId = useMemo(() => new Map(episodes.map((episode) => [episode.id, episode])), [episodes]);
  const newest = useMemo(() => episodes.toReversed(), [episodes]);
  // One the feed no longer has stays saved, in case it comes back, and is not shown.
  const listed = collection.episodes.flatMap((id) => byId.get(id) ?? []);
  const added = addedByTitle(collection, episodes);
  const total = listed.length + added.length;
  const place = (id: string, before: string) =>
    change((c) => ({ episodes: moved(c.episodes, c.episodes.indexOf(id), c.episodes.indexOf(before)) }));
  const match = collection.match?.length ? collection.match : undefined;

  return (
    <div class="space-y-10 py-8">
      <section aria-label="About the collection" class="space-y-4">
        <Field label="Name" error={touched && !collection.title.trim() ? 'Add a name.' : null}>
          {(control) => (
            <input
              id={control.id}
              aria-describedby={control.describedBy}
              aria-invalid={control.invalid}
              value={collection.title}
              onInput={(event) => change(() => ({ title: event.currentTarget.value }))}
              onBlur={() => setTouched(true)}
              class={inputClass}
            />
          )}
        </Field>
        <Field label="Intro" hint="Optional. A sentence or two at the top of its page.">
          {(control) => (
            <textarea
              id={control.id}
              aria-describedby={control.describedBy}
              rows={2}
              value={collection.intro ?? ''}
              onInput={(event) => change(() => ({ intro: event.currentTarget.value || undefined }))}
              class={`${inputClass} field-sizing-content min-h-20 resize-y leading-relaxed`}
            />
          )}
        </Field>
        <p class="font-mono text-[13px] break-all text-muted">
          {props.siteUrl.replace(/^https?:\/\//, '')}/collections/{collection.slug}
        </p>
      </section>

      {episodes.length > 0 ? (
        <>
          <section aria-labelledby="collection-episodes" class="space-y-3 border-t border-hair pt-8">
            <div class="flex items-baseline justify-between gap-3">
              <h3 id="collection-episodes" class="text-[15px] font-medium text-soft">
                Episodes, in the order they play
              </h3>
              <span class="text-[14px] text-muted tabular-nums">{total === 1 ? '1 episode' : `${total} episodes`}</span>
            </div>
            {listed.length > 0 && (
              <ol class="divide-y divide-hair rounded-xl bg-panel/60 ring-1 ring-hair">
                {listed.map((episode, index) => (
                  <li
                    key={episode.id}
                    draggable
                    onDragStart={(event) => {
                      drag(episode.id);
                      // Firefox drags nothing without data.
                      event.dataTransfer?.setData('text/plain', episode.title);
                    }}
                    onDragOver={(event) => held.current && event.preventDefault()}
                    onDrop={(event) => {
                      if (!held.current) return;
                      event.preventDefault();
                      if (held.current !== episode.id) place(held.current, episode.id);
                    }}
                    onDragEnd={() => drag(null)}
                    class={`flex cursor-grab flex-wrap items-center gap-x-1 py-2 pr-2 pl-3.5 ${dragged === episode.id ? 'opacity-40' : ''}`}
                  >
                    <span class="flex min-w-0 flex-1 basis-64">
                      <EpisodeLine episode={episode} />
                    </span>
                    <span class="flex shrink-0">
                      <button
                        type="button"
                        class={smallButton}
                        disabled={index === 0}
                        aria-label={`Move ${episodeName(episode)} up`}
                        onClick={() => place(episode.id, listed[index - 1]!.id)}
                      >
                        Up
                      </button>
                      <button
                        type="button"
                        class={smallButton}
                        disabled={index === listed.length - 1}
                        aria-label={`Move ${episodeName(episode)} down`}
                        onClick={() => place(episode.id, listed[index + 1]!.id)}
                      >
                        Down
                      </button>
                      <button
                        type="button"
                        class={smallButton}
                        aria-label={`Remove ${episodeName(episode)}`}
                        onClick={() => change((c) => withoutEpisode(c, episode.id))}
                      >
                        Remove
                      </button>
                    </span>
                  </li>
                ))}
              </ol>
            )}
            {listed.length > 1 && (
              <div class="flex gap-5">
                <button type="button" class={textButton} onClick={() => change((c) => ({ episodes: byDate(c.episodes, episodes) }))}>
                  Oldest first
                </button>
                <button
                  type="button"
                  class={textButton}
                  onClick={() => change((c) => ({ episodes: byDate(c.episodes, episodes, true) }))}
                >
                  Newest first
                </button>
              </div>
            )}
            {total === 0 && (
              <p class="text-[14px] text-muted">No episodes yet. Find some below. A collection with none isn’t published.</p>
            )}
            <EpisodeSearch
              label={collection.title || 'the collection'}
              newest={newest}
              chosen={new Set(collection.episodes)}
              onAdd={(ids) => change((c) => withEpisodes(c, ids, episodes))}
            />
          </section>

          <section aria-label="New episodes" class="space-y-4 border-t border-hair pt-8">
            <Toggle
              label="Add episodes by title"
              description="Every episode with these words in its title joins after the ones above, new ones too. Ones you remove stay out."
              checked={match !== undefined}
              onChange={(on) => change((c) => ({ match: on ? [c.title] : undefined, exclude: undefined }))}
            />
            {match !== undefined && (
              <>
                {match.map((words, index) => (
                  <Field key={index} label="Words in the title" error={matchProblem(words)}>
                    {(control) => (
                      <input
                        id={control.id}
                        aria-describedby={control.describedBy}
                        aria-invalid={control.invalid}
                        value={words}
                        onInput={(event) => change((c) => ({ match: c.match?.with(index, event.currentTarget.value) }))}
                        class={inputClass}
                      />
                    )}
                  </Field>
                ))}
                {added.length > 0 ? (
                  <ul aria-label="Added by title" class="max-h-72 divide-y divide-hair overflow-y-auto rounded-xl ring-1 ring-hair">
                    {added.map((episode) => (
                      <li key={episode.id} class="flex items-center gap-x-1 py-2 pr-2 pl-3.5">
                        <EpisodeLine episode={episode} />
                        <button
                          type="button"
                          class={smallButton}
                          aria-label={`Remove ${episodeName(episode)}`}
                          onClick={() => change((c) => withoutEpisode(c, episode.id))}
                        >
                          Remove
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  !match.some(matchProblem) && <p class="text-[14px] text-muted">No other episode has these words yet.</p>
                )}
              </>
            )}
          </section>
        </>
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
            props.update((d) => ({ ...d, collections: d.collections?.filter((c) => c.slug !== collection.slug) }));
            props.onRemoved();
          }}
        >
          Remove {collection.title || 'this collection'}
        </button>
      </div>
    </div>
  );
}
