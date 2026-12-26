// Episodes as the people and sponsor pages pick them: a list of the ones
// chosen, newest first, and a search that adds more, one or all matches.
import { useId, useMemo, useState } from 'preact/hooks';

import type { EpisodeId } from '../../server/cast';
import type { FeedEpisode } from '../../server/feed';
import { inputClass, textButton } from './ui';

/** An episode from the feed, with its `<podcast:person>` tags, which publication counts too. */
export type EpisodeOption = FeedEpisode;

const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export const episodeName = (episode: EpisodeOption) =>
  episode.number ? `${episode.number}. ${episode.title}` : episode.title;

export function EpisodeLine(props: { episode: EpisodeOption }) {
  const { episode } = props;
  return (
    <span class="flex min-w-0 flex-1 items-baseline gap-3">
      <span class="min-w-0 flex-1 truncate text-[15px] text-ink">{episodeName(episode)}</span>
      {episode.published > 0 && (
        <span class="shrink-0 text-[13px] text-muted tabular-nums">{date.format(episode.published)}</span>
      )}
    </span>
  );
}

const SHOWN = 8;

export function EpisodeList(props: {
  label: string;
  /** Every episode, oldest first. */
  episodes: readonly EpisodeOption[];
  chosen: ReadonlySet<EpisodeId>;
  onChange: (ids: EpisodeId[], on: boolean) => void;
  /** Said when nothing is chosen. */
  empty: string;
  /** Why an episode is chosen without being listed by hand, e.g. a hosting run. */
  note?: (id: EpisodeId) => string | undefined;
}) {
  const [showAll, setShowAll] = useState(false);
  const headingId = useId();
  const newest = useMemo(() => [...props.episodes].reverse(), [props.episodes]);
  const chosen = newest.filter((episode) => props.chosen.has(episode.id));
  const listed = showAll ? chosen : chosen.slice(0, SHOWN);

  return (
    <div role="group" aria-labelledby={headingId} class="space-y-3">
      <div class="flex items-baseline justify-between gap-3">
        <h3 id={headingId} class="text-[15px] font-medium text-soft">
          {props.label}
        </h3>
        <span class="text-[14px] text-muted tabular-nums">
          {chosen.length === 1 ? '1 episode' : `${chosen.length} episodes`}
        </span>
      </div>
      {chosen.length ? (
        <ul class="divide-y divide-hair rounded-xl bg-panel/60 ring-1 ring-hair">
          {listed.map((episode) => (
            <li key={episode.id} class="flex items-center gap-3 py-2 pr-2 pl-3.5">
              <EpisodeLine episode={episode} />
              {props.note?.(episode.id) && (
                <span class="shrink-0 text-[13px] text-muted">{props.note(episode.id)}</span>
              )}
              <button
                type="button"
                class="shrink-0 rounded-full px-2.5 py-1 text-[13px] text-muted transition hover:bg-raised hover:text-ink"
                onClick={() => props.onChange([episode.id], false)}
                aria-label={`Remove ${episodeName(episode)}`}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p class="text-[14px] text-muted">{props.empty}</p>
      )}
      {chosen.length > SHOWN && (
        <button type="button" class={textButton} onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show fewer' : `Show all ${chosen.length}`}
        </button>
      )}
      <EpisodeSearch label={props.label} newest={newest} chosen={props.chosen} onAdd={(ids) => props.onChange(ids, true)} />
    </div>
  );
}

/** Finds episodes by title or number, newest first, and adds one or all of them. */
export function EpisodeSearch(props: {
  label: string;
  newest: readonly EpisodeOption[];
  /** Left out of what is found. */
  chosen: ReadonlySet<EpisodeId>;
  onAdd: (ids: EpisodeId[]) => void;
}) {
  const [query, setQuery] = useState('');
  const searchId = useId();
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = words.length
    ? props.newest.filter(
        (episode) =>
          !props.chosen.has(episode.id) &&
          words.every((word) => `${episode.number ?? ''} ${episode.title}`.toLowerCase().includes(word))
      )
    : [];

  return (
    <div class="space-y-2">
      <label for={searchId} class="sr-only">
        Find episodes to add to {props.label.toLowerCase()}
      </label>
      <input
        id={searchId}
        type="search"
        placeholder="Find an episode by title or number"
        value={query}
        onInput={(event) => setQuery(event.currentTarget.value)}
        class={inputClass}
      />
      {words.length > 0 &&
        (matches.length ? (
          <div class="rounded-xl ring-1 ring-hair">
            <ul class="max-h-72 divide-y divide-hair overflow-y-auto">
              {matches.map((episode) => (
                <li key={episode.id}>
                  <button
                    type="button"
                    class="flex w-full items-center gap-3 px-3.5 py-2 text-left transition hover:bg-raised"
                    onClick={() => props.onAdd([episode.id])}
                  >
                    <EpisodeLine episode={episode} />
                    <span class="shrink-0 text-[13px] text-aqua">Add</span>
                  </button>
                </li>
              ))}
            </ul>
            {matches.length > 1 && (
              <div class="border-t border-hair px-3.5 py-2">
                <button
                  type="button"
                  class={textButton}
                  onClick={() => {
                    props.onAdd(matches.map((episode) => episode.id));
                    setQuery('');
                  }}
                >
                  Add all {matches.length}
                </button>
              </div>
            )}
          </div>
        ) : (
          <p class="text-[14px] text-muted">No other episode matches “{query.trim()}”.</p>
        ))}
    </div>
  );
}

/** Choose one episode, or none: "from the first" or "until now". */
export function EpisodeSelect(props: {
  label: string;
  none: string;
  episodes: readonly EpisodeOption[];
  value: EpisodeId | undefined;
  onChange: (id: EpisodeId | undefined) => void;
}) {
  const id = useId();
  const newest = useMemo(() => [...props.episodes].reverse(), [props.episodes]);
  return (
    <div class="min-w-0 flex-1 space-y-2">
      <label for={id} class="text-[15px] font-medium text-soft">
        {props.label}
      </label>
      <select
        id={id}
        value={props.value ?? ''}
        onChange={(event) => props.onChange(event.currentTarget.value || undefined)}
        class={`${inputClass} appearance-auto`}
      >
        <option value="">{props.none}</option>
        {newest.map((episode) => (
          <option key={episode.id} value={episode.id}>
            {episodeName(episode)}
          </option>
        ))}
      </select>
    </div>
  );
}
