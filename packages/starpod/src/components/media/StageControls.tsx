import { useLayoutEffect, useRef, useState } from 'preact/hooks';

import { QueueIcon } from '../icons';
import PlayGlyph from './PlayGlyph';
import PlayToggle from './PlayToggle';
import {
  activeMedium,
  currentEpisode,
  dequeue,
  enqueue,
  failure,
  FAILED,
  isBuffering,
  isPlaying,
  lengthOf,
  mediaDuration,
  setMedium,
  playEpisode,
  queue,
  useStored,
  type PlayableEpisode
} from '../state';
import { spokenEpisodeLabel } from '../../utils/episode-label';
import { formatClock, formatMoment, readMoment } from '../../lib/moment';
import { seek, startEngine, watchStage } from './engine';
import { clip, offered, offerMoment, takeMoment } from './linked';
import { resumePoint } from './position';
import MediumSwitch from './MediumSwitch';
import ShareMenu from './ShareMenu';

type Props = {
  episode: PlayableEpisode;
  /**
   * `overlay`: the large play control over the stage frame (also keeps the
   * stage's state attributes in sync). `actions`: the play button and
   * Watch/Listen switch beside the title.
   */
  part: 'overlay' | 'actions';
};

const LINK =
  'cursor-pointer rounded-full border-0 bg-transparent px-1 py-2 font-demibold text-accent-ink underline underline-offset-3 transition-colors hover:text-ink';

export default function StageControls({ episode, part }: Props) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [resumeAt, setResumeAt] = useState(0);
  // The server knows no moment, and the stage's other island may have read it
  // already: the first render matches the markup without it.
  const [mounted, setMounted] = useState(false);

  const isCurrent = currentEpisode.value?.id === episode.id;
  const playing = isCurrent && isPlaying.value;
  const watching = isCurrent && activeMedium.value === 'watch';
  const buffering = playing && isBuffering.value;
  const queued = useStored(queue, []).some((item) => item.id === episode.id);

  // Read again when it stops being current: it has just been played.
  useLayoutEffect(() => {
    startEngine();
    setMounted(true);
    setResumeAt(resumePoint(episode.id));
  }, [episode.id, isCurrent]);

  // An episode's own page opens at the moment its link names. While that
  // episode is playing already, following the link goes there.
  useLayoutEffect(() => {
    const moment = readMoment(location.search);
    const length = lengthOf(episode);
    if (
      part !== 'overlay' ||
      !moment ||
      !anchor.current?.closest('[data-stage][data-variant="page"]') ||
      (length && moment.start >= length)
    ) {
      return;
    }
    const withdraw = offerMoment(episode.id, moment);
    if (withdraw && isPlaying.peek() && currentEpisode.peek()?.id === episode.id) {
      seek(takeMoment(episode.id)!);
    }
    return withdraw;
  }, [episode.id, episode.duration, part]);

  // Reflect state on the stage so CSS can stage the light, swap artwork for
  // video, and pin the frame while watching.
  useLayoutEffect(() => {
    if (part !== 'overlay') {
      return;
    }
    const stage = anchor.current?.closest<HTMLElement>('[data-stage]');
    if (!stage) {
      return;
    }
    stage.toggleAttribute('data-current', isCurrent);
    stage.toggleAttribute('data-playing', playing);
    stage.toggleAttribute('data-watching', watching);
    stage.toggleAttribute('data-buffering', buffering);
  });

  // The picture leaves for its picture-in-picture place while the stage is
  // scrolled away, and comes back with it.
  useLayoutEffect(() => {
    const room = anchor.current?.closest('[data-stage]')?.querySelector<HTMLElement>('.stage-room');
    return part === 'overlay' && isCurrent && room ? watchStage(room) : undefined;
  }, [isCurrent, part]);

  const failed = mounted && failure.value?.id === episode.id ? failure.value.of : null;
  const ready = mounted && offered.value?.id === episode.id ? offered.value : null;
  const inside = mounted && !ready && clip.value?.id === episode.id ? clip.value : null;
  const resumes = resumeAt > 0 && !isCurrent;
  const verb = mounted && playing
    ? 'Pause'
    : inside?.phase === 'over' && !(mediaDuration.value && inside.end >= mediaDuration.value)
      ? 'Keep playing'
      : resumes && !ready
        ? 'Resume'
        : 'Play';
  const from = ready && !playing ? ` from ${formatClock(ready.start)}` : '';

  if (part === 'overlay') {
    return (
      <span
        class="pointer-events-none absolute inset-0 z-3 flex items-end justify-start gap-3 p-[clamp(14px,2.5vw,28px)]"
        ref={anchor}
      >
        <PlayToggle
          class="stage-play"
          episode={episode}
          labelFor={() =>
            `${verb} ${spokenEpisodeLabel(episode.episodeNumber)}${from}: ${episode.title}`
          }
          size={30}
        />
        {!playing && (ready || resumes) && (
          <span class="rounded-full bg-media-glass px-3 py-[0.35rem] text-sm font-demibold text-on-media tabular-nums backdrop-blur-sm">
            {!ready
              ? `Resume at ${formatClock(resumeAt)}`
              : `${ready.end === undefined ? 'From' : 'Clip,'} ${formatMoment(ready)}`}
          </span>
        )}
      </span>
    );
  }

  // The way out of the moment, whatever it is doing: past a clip's end, back
  // to its start, or to where the episode would have started without it.
  const other = failed === 'episode'
    ? null
    : ready && !playing
      ? {
          label:
            resumeAt > 0
              ? `Resume at ${formatClock(resumeAt)} instead`
              : 'Start from the beginning',
          go: () => {
            offered.value = null;
            clip.value = null;
            // Loaded already, Play alone goes on from where it is paused.
            if (isCurrent) {
              seek(resumeAt);
            }
            playEpisode(episode);
          }
        }
      : inside?.phase === 'playing'
        ? {
            note: `Stops at ${formatClock(inside.end)}`,
            label: 'Keep playing after',
            go: () => (clip.value = { ...inside, phase: 'through' })
          }
        : inside?.phase === 'over'
          ? {
              label: 'Replay the clip',
              go: () => {
                clip.value = { ...inside, phase: 'playing' };
                seek(inside.start);
                isPlaying.value = true;
              }
            }
          : mounted
            ? null
            : { label: 'Start from the beginning', go: () => {} };

  return (
    <div class="stage-actions @container/actions flex flex-wrap items-center gap-3">
      <button class="button-primary" onClick={() => playEpisode(episode)} type="button">
        <PlayGlyph playing={playing} size={18} />
        <span>
          {verb === 'Resume'
            ? `Resume at ${formatClock(resumeAt)}`
            : from
              ? `Play${ready!.end === undefined ? '' : ' clip'}${from}`
              : verb === 'Keep playing'
                ? verb
                : `${verb} episode`}
        </span>
      </button>
      {episode.video && <MediumSwitch />}
      {/* Not offered for the episode that is playing, but it keeps its place
          (unseen, and out of reach) at the end, so the row never changes
          height: on a phone it can be a line of its own. */}
      <button
        aria-hidden={mounted && isCurrent ? 'true' : undefined}
        aria-pressed={queued}
        class="button-secondary inert:order-last"
        inert={mounted && isCurrent}
        onClick={() => (queued ? dequeue(episode.id) : enqueue(episode))}
        title={queued ? 'Remove from Up next' : 'Play after the current episode'}
        type="button"
      >
        <QueueIcon queued={queued} size={18} />
        <span>Up next</span>
      </button>
      <ShareMenu episode={episode} />
      {failed && (
        <span class="flex items-center gap-2 text-sm @max-md/actions:order-last @max-md/actions:basis-full">
          <span class="text-ink">{FAILED[failed]}</span>
          <button
            class={LINK}
            onClick={() => (failed === 'video' ? setMedium('watch') : playEpisode(episode))}
            type="button"
          >
            Try again
          </button>
        </span>
      )}
      {/* On a page the browser loads at a moment, it keeps its place from the
          first paint until the moment is read (EpisodeStage.astro). */}
      {other && (
        <span
          class={`${mounted ? 'flex' : 'invisible hidden in-data-[opens-later=load]:flex'} items-center gap-2 text-sm text-muted tabular-nums @max-md/actions:order-last @max-md/actions:basis-full`}
        >
          {other.note}
          <button
            class={LINK}
            onClick={other.go}
            type="button"
          >
            {other.label}
          </button>
        </span>
      )}
    </div>
  );
}
