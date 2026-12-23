import { useComputed } from '@preact/signals';

import type { Chapter } from '../../lib/chapters';
import { formatClock } from '../../utils/playable';
import { ArrowOutIcon } from '../icons';
import { chapterIndexAt } from '../media/chapters';
import { currentEpisode, currentTime, seekToEpisode, type PlayableEpisode } from '../state';

type Props = { chapters: Array<Chapter>; episode: PlayableEpisode };

/**
 * The episode's chapters, each a link to its moment that plays from there.
 * While the episode is loaded, the chapter being heard is marked.
 */
export default function Chapters({ chapters, episode }: Props) {
  const live = useComputed(() =>
    currentEpisode.value?.id === episode.id ? chapterIndexAt(chapters, currentTime.value) : -1
  );
  const long = chapters.at(-1)!.start >= 3600;
  return (
    <ol class="chapters -mx-3 my-0 list-none gap-x-8 p-0 lg:columns-2">
      {chapters.map(({ start, title, url }, i) => (
        <li class="flex break-inside-avoid items-center" key={start}>
          <a
            aria-current={live.value === i ? 'true' : undefined}
            class="group flex min-h-11 min-w-0 flex-1 items-baseline gap-4 rounded-row px-3 py-2.5 text-base leading-snug font-semibold text-ink no-underline transition-colors hover:bg-raised focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent aria-current:bg-accent-soft aria-current:text-accent-ink"
            href={`/${episode.slug ?? episode.episodeNumber}?t=${Math.floor(start)}`}
            onClick={(event) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                return;
              }
              event.preventDefault();
              seekToEpisode(episode, start);
            }}
          >
            <span class={`${long ? 'w-[7ch]' : 'w-[5ch]'} flex-none text-sm font-medium text-muted tabular-nums group-aria-current:text-accent-ink`}>
              {formatClock(start)}
            </span>
            <span class="min-w-0 wrap-anywhere">{title}</span>
          </a>
          {url && (
            <a aria-label={`Link for ${title}`} class="icon-button flex-none" href={url} rel="noopener" target="_blank">
              <ArrowOutIcon size={16} />
            </a>
          )}
        </li>
      ))}
    </ol>
  );
}
