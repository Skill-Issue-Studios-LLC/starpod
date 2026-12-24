import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { TranscriptCue } from '../../lib/cues';
import { formatClock } from '../../utils/playable';
import { mediaDuration, type PlayableEpisode } from '../state';
import { chapterIndexAt, chapters, currentChapter } from './chapters';
import { cueIndexAt, loadCues } from './cue-cache';
import { seek, skip } from './engine';

type Props = {
  duration: number;
  episode: PlayableEpisode;
  time: number;
};

const BUBBLE_HALF = 160;
const EDGE = 12;
/** How far (px) a finger goes along the track before it is seeking. */
const SLOP = 8;
/** What an arrow key moves by, in seconds: the slider's own step is one. */
const ARROWS: Record<string, number> = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 };

/**
 * Where each chapter begins, as a gap in the track (its thumb's center stops
 * half a thumb short of either end). Apart from the scrubber, which renders
 * on every tick.
 */
export function ChapterTicks({ episode }: { episode: PlayableEpisode }) {
  const duration = mediaDuration.value || episode.duration || 0;
  return (
    <span aria-hidden="true" class="chapter-ticks pointer-events-none absolute inset-x-[calc(var(--ship)/2)] top-1/2 h-1 -translate-y-1/2">
      {chapters.value
        .filter(({ start }) => start > 0 && start < duration)
        .map(({ start }) => (
          <i
            class="chapter-tick absolute inset-y-0 w-0.5 -translate-x-1/2 bg-surface"
            key={start}
            style={{ left: `${((start / duration) * 100).toFixed(3)}%` }}
          />
        ))}
    </span>
  );
}

/**
 * The dock's timeline. Hovering it (or dragging it on touch) previews the
 * moment under the pointer: its time, who is speaking, and what they say,
 * typeset in that speaker's voice. Transcripts load on first approach.
 */
export default function Scrubber({ duration, episode, time }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [cues, setCues] = useState<Array<TranscriptCue> | null>(null);
  const [preview, setPreview] = useState<{ at: number; x: number; top: number } | null>(null);
  /**
   * A finger on the track: where it came down, the episode and the playhead
   * then, and the moment under it. Nothing seeks until it lifts or moves
   * along the track, since a finger going up or down it is scrolling the
   * card; nor once another episode has taken over under it.
   */
  const touch = useRef<{
    x: number;
    y: number;
    id: string;
    from: number;
    held: number | null;
    seeks: boolean;
  } | null>(null);
  const outlived = () => touch.current !== null && touch.current.id !== episode.id;
  const [dock] = useState(() => document.querySelector('.dock') ?? document.body);

  const slug = useRef(episode.slug);
  slug.current = episode.slug;
  useEffect(() => {
    setCues(null);
    if (outlived()) {
      setPreview(null);
    }
  }, [episode.slug]);

  const warm = () => {
    const asked = episode.slug;
    if (!cues && asked) {
      // An answer for an episode that is no longer this one is dropped.
      void loadCues(asked).then((loaded) => slug.current === asked && setCues(loaded));
    }
  };

  const show = (clientX: number) => {
    const rect = input.current?.getBoundingClientRect();
    if (!rect || !duration) {
      return;
    }
    const fraction = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
    const half = Math.min(BUBBLE_HALF, window.innerWidth / 2 - EDGE);
    setPreview({
      at: fraction * duration,
      x: Math.min(window.innerWidth - EDGE - half, Math.max(EDGE + half, clientX)),
      top: rect.top
    });
  };

  const cue =
    preview && cues?.length ? cues[cueIndexAt(cues, preview.at)] : undefined;
  const chapter =
    preview ? chapters.value[chapterIndexAt(chapters.value, preview.at)] : undefined;

  return (
    <>
      <input
        aria-label="Seek"
        aria-valuetext={`${formatClock(time)} of ${formatClock(duration)}${currentChapter.value ? `, ${currentChapter.value.title}` : ''}`}
        class="scrubber"
        max={duration || 1}
        min={0}
        onInput={(event) => {
          const value = Number((event.target as HTMLInputElement).value);
          if (outlived()) {
            (event.target as HTMLInputElement).value = String(time);
            return;
          }
          if (touch.current && !touch.current.seeks) {
            touch.current.held = value;
            (event.target as HTMLInputElement).value = String(time);
            return;
          }
          seek(value);
          if (touch.current && input.current) {
            const rect = input.current.getBoundingClientRect();
            show(rect.left + (duration ? (value / duration) * rect.width : 0));
          }
        }}
        onKeyDown={(event) => {
          const by = ARROWS[event.key];
          if (by && !event.altKey && !event.ctrlKey && !event.metaKey) {
            event.preventDefault();
            skip(by);
          }
        }}
        onPointerDown={(event) => {
          warm();
          if (event.pointerType !== 'mouse') {
            touch.current = { x: event.clientX, y: event.clientY, id: episode.id, from: time, held: null, seeks: false };
            show(event.clientX);
          }
        }}
        onPointerEnter={warm}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') {
            setPreview(null);
          }
        }}
        onPointerMove={(event) => {
          if (outlived()) {
            return;
          }
          if (touch.current && !touch.current.seeks) {
            const across = Math.abs(event.clientX - touch.current.x);
            touch.current.seeks = across > SLOP && across > Math.abs(event.clientY - touch.current.y);
          }
          if (event.pointerType === 'mouse' || touch.current) {
            show(event.clientX);
          }
        }}
        onPointerUp={(event) => {
          if (event.pointerType !== 'mouse') {
            const tap = outlived() ? null : touch.current;
            touch.current = null;
            if (tap && !tap.seeks && tap.held !== null) {
              seek(tap.held);
            }
            setPreview(null);
          }
        }}
        onPointerCancel={() => {
          if (touch.current?.seeks && !outlived()) {
            seek(touch.current.from);
          }
          touch.current = null;
          setPreview(null);
        }}
        ref={input}
        step={1}
        type="range"
        value={time}
      />
      {/* The ship's exhaust (the thumb is the ship): sparks trailing its tail,
          carried along by the media clock's progress (player.css). */}
      <span aria-hidden="true" class="ship-particles">
        <i />
        <i />
        <i />
        <i />
        <i />
      </span>
      {/* Rendered beside the player, not inside it: the player's parts are
          transformed while they travel, and the bubble is fixed to the screen. */}
      {createPortal(
        <div
          aria-hidden="true"
          class="scrub-preview pointer-events-none fixed top-[var(--top,100vh)] left-[var(--x,50vw)] z-60 flex w-max max-w-[min(320px,calc(100vw-24px))] origin-[50%_100%] flex-col gap-1 rounded-[12px] border border-line bg-surface px-[13px] pt-2.5 pb-[11px] opacity-0 shadow-float scale-94 [transition:opacity_160ms_var(--ease-out),scale_240ms_var(--ease-out)] -translate-x-1/2 -translate-y-[calc(100%+14px)] data-open:opacity-100 data-open:scale-100"
          data-open={preview ? '' : undefined}
          style={
            preview
              ? { '--x': `${preview.x}px`, '--top': `${preview.top}px` }
              : undefined
          }
        >
          <span class="text-xs font-bold text-accent-ink tabular-nums">
            {formatClock(preview?.at ?? 0)}
            {cue?.n && <span class="font-semibold text-muted"> · {cue.n}</span>}
          </span>
          {chapter && <span class="text-sm leading-snug font-demibold text-balance text-ink">{chapter.title}</span>}
          {cue && (
            <span class="scrub-preview-line line-clamp-3 text-md leading-snug text-pretty text-ink" data-v={cue.v ?? 'none'}>
              {cue.t}
            </span>
          )}
        </div>,
        dock
      )}
    </>
  );
}
