import { computed, useComputed, useSignal } from '@preact/signals';
import { useLayoutEffect, useMemo, useRef } from 'preact/hooks';

import type { TranscriptCue } from '../../lib/cues';
import { leftOff } from '../../lib/left-off';
import { formatClock } from '../../utils/playable';
import {
  currentEpisode,
  currentTime,
  playerHasMoved,
  seekToEpisode,
  type PlayableEpisode
} from '../state';
import { cueIndexAt, loadCues } from './cue-cache';
import LeftOff from './LeftOff';
import { offered } from './linked';
import { leftOffAt } from './position';

type Props = {
  episode: PlayableEpisode;
  /** The first `OPENING` lines, which the page arrives with; empty without a transcript. */
  opening: Array<TranscriptCue>;
};

/** How many lines the script shows before it plays. */
export const OPENING = 4;

const BEFORE = 5;
const AFTER = 2;
// Further than this and the lines on screen aren't the same conversation:
// crossfade instead of flying lines across unrelated text.
const JUMP = 3;
const EASE = 'cubic-bezier(0.25, 1, 0.5, 1)';
const MOVE_MS = 720;

type Box = { top: number; left: number; right: number; size: number };

/**
 * FLIP the script from its last layout to its new one. Sizes and line
 * positions change instantly in the layout (no reflowing transitions, so the
 * text never re-wraps mid-motion); each line then animates from where it was
 * to where it is using transforms only: the new live line swells, spoken
 * lines glide up as they shrink, and arrivals fade up from below.
 */
function useFlip(
  list: { current: HTMLOListElement | null },
  anchor: number,
  cues: Array<TranscriptCue>
) {
  const boxes = useRef(new Map<number, Box>());
  const lastAnchor = useRef<number | null>(null);

  useLayoutEffect(() => {
    const ol = list.current;
    if (!ol) {
      return;
    }
    // Off screen the lines skip rendering (content-visibility), so nothing
    // is measured or animated there; back on screen, the next change starts
    // from where the lines are.
    if (ol.firstElementChild?.checkVisibility?.({ contentVisibilityAuto: true }) === false) {
      boxes.current = new Map();
      lastAnchor.current = null;
      return;
    }
    const calm =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const previous = boxes.current;
    const next = new Map<number, Box>();
    const moved = lastAnchor.current !== null && lastAnchor.current !== anchor;
    const jumped = moved && Math.abs(anchor - lastAnchor.current!) > JUMP;
    const origin = ol.getBoundingClientRect();

    for (const li of Array.from(ol.children) as Array<HTMLElement>) {
      li.getAnimations?.().forEach((animation) => animation.cancel());
      const index = Number(li.dataset.index);
      const rect = li.getBoundingClientRect();
      const box = {
        top: rect.top - origin.top,
        left: rect.left - origin.left,
        right: rect.right - origin.left,
        size: parseFloat(getComputedStyle(li).fontSize) || 16
      };
      next.set(index, box);
      if (!moved || jumped || calm) {
        continue;
      }
      const before = previous.get(index);
      if (!before) {
        li.animate?.([{ opacity: 0, transform: 'translateY(18px)' }, {}], {
          duration: MOVE_MS,
          easing: EASE
        });
        continue;
      }
      const fromRight = li.dataset.v === '1';
      const dx = fromRight ? before.right - box.right : before.left - box.left;
      const dy = before.top - box.top;
      const scale = before.size / box.size;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(scale - 1) < 0.01) {
        continue;
      }
      li.style.transformOrigin = fromRight ? 'top right' : 'top left';
      li.animate?.(
        [{ transform: `translate(${dx}px, ${dy}px) scale(${scale})` }, { transform: 'none' }],
        { duration: MOVE_MS, easing: EASE }
      );
    }

    if (jumped && !calm) {
      ol.animate?.([{ opacity: 0.1 }, { opacity: 1 }], { duration: 420, easing: EASE });
    }
    boxes.current = next;
    lastAnchor.current = anchor;
  }, [anchor, cues, list]);
}

/**
 * The stage's signature: the conversation typeset live beside the
 * player. Each voice speaks in its own face, the line being heard swells, and
 * lines already spoken shrink back into the page. Any line seeks.
 */
export default function LiveScript({ episode, opening }: Props) {
  const loaded = useSignal<Array<TranscriptCue> | null>(null);

  // Fetched as hydration completes, not after the next frame; again for a
  // new episode, whose lines replace the last one's (a reply for the old one
  // arriving late is dropped).
  useLayoutEffect(() => {
    if (!episode.slug) {
      loaded.value = [];
      return;
    }
    let current = true;
    loaded.value = null;
    void loadCues(episode.slug).then((next) => {
      if (current) {
        loaded.value = next;
      }
    });
    return () => {
      current = false;
    };
  }, [episode.slug]);

  const list = useRef<HTMLOListElement>(null);
  // Only the playing episode's stage reads the clock, and it re-renders only
  // when the live line moves. Under a link, Play starts somewhere else.
  const live = useComputed(() => {
    const lines = loaded.value;
    if (
      !lines?.length ||
      currentEpisode.value?.id !== episode.id ||
      offered.value?.id === episode.id
    ) {
      return -1;
    }
    return cueIndexAt(lines, currentTime.value + 0.25);
  }).value;
  // The opening lines hold the stage's height from the server's HTML until
  // the rest arrive, or for good if they can't be fetched.
  const cues = loaded.value?.length ? loaded.value : opening;
  const speakers = useMemo(
    () => new Set(cues.map((cue) => cue.n).filter(Boolean)).size,
    [cues]
  );

  // A link to a moment says where to start; otherwise, back after a break,
  // the script opens on what was being said when the visitor stopped.
  // (The server has no saved place, and no address to ask about.)
  const stopped = useMemo(
    () =>
      computed(() => {
        const place = leftOffAt(episode.id, episode.duration);
        return place &&
          !playerHasMoved(episode.id, place) &&
          !new URLSearchParams(location.search).has('t')
          ? place
          : 0;
      }),
    [episode.id, episode.duration]
  ).value;
  const stage = useRef<Element | null>(null);
  const holdsPlace = stopped > 0 && cues.length > 0;
  useLayoutEffect(() => {
    stage.current ??= list.current?.closest('[data-stage]') ?? null;
    stage.current?.toggleAttribute('data-left-off', holdsPlace);
  }, [holdsPlace]);
  // Not from the opening lines: they end before most places.
  const heard = loaded.value;
  const passage = useMemo(
    () => (stopped && heard ? leftOff(heard, stopped) : null),
    [heard, stopped]
  );

  // Idle (not this episode, or not started): the line it will start on (the
  // opening one, or a link's) already holds the stage at full voice, with
  // what follows waiting below it.
  const first = useComputed(() => {
    const moment = offered.value;
    // A link's time is its line's, rounded down to the second.
    return moment?.id === episode.id && loaded.value?.length
      ? cueIndexAt(loaded.value, moment.start + 0.9)
      : 0;
  }).value;
  const idle = live === -1;
  const anchor = idle ? first : live;
  useFlip(list, idle ? -1 : anchor, cues);

  if (cues.length === 0) {
    return <div class="script" data-state="empty" />;
  }

  if (passage) {
    return <LeftOff episode={episode} passage={passage} />;
  }

  const start = idle ? anchor : Math.max(0, anchor - BEFORE);
  const end = Math.min(cues.length, anchor + (idle ? OPENING : AFTER + 1));
  const visible = cues.slice(start, end);

  return (
    <ol
      aria-label="Live transcript"
      class="script"
      data-loaded={loaded.value ? '' : undefined}
      data-state={idle ? 'preview' : 'live'}
      data-voices={speakers}
      ref={list}
    >
      {visible.map((cue, offset) => {
        const index = start + offset;
        const distance = index - anchor;
        return (
          <li
            class="script-line"
            data-d={Math.max(-5, Math.min(2, distance))}
            data-index={index}
            data-long={cue.t.length > 90 ? '' : undefined}
            data-v={cue.v ?? 'none'}
            key={index}
          >
            <button
              class="script-seek"
              onClick={() => seekToEpisode(episode, cue.s)}
              type="button"
            >
              {/* What the button does, before the line it is named by: its
                  words are the line, so they have to be in its name. */}
              <span class="sr-only">Play from</span>
              <span class="script-meta">
                {formatClock(cue.s)}
                {cue.n && ` · ${cue.n}`}
              </span>
              <span class="script-text">{cue.t}</span>
            </button>
          </li>
        );
      })}
    </ol>
  );
}
