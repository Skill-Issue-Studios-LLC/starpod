import { effect, untracked, useComputed } from '@preact/signals';
import { render as mount } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

import { startEngine } from './media/engine';
import PlayGlyph from './media/PlayGlyph';
import PlayToggle from './media/PlayToggle';
import { resumePoint } from './media/position';
import { spokenEpisodeLabel } from '../utils/episode-label';
import { formatClock } from '../utils/playable';
import {
  currentEpisode,
  dequeue,
  enqueue,
  failure,
  isPlaying,
  playEpisode,
  queue,
  queueTitle,
  type PlayableEpisode
} from './state';

type Props = {
  episode: PlayableEpisode | null;
  /**
   * `row`: the round play disc on an episode card. `disc`: the large disc
   * over featured media. `pill`: a labeled primary button that offers to
   * resume where the visitor left off.
   */
  look?: 'row' | 'disc' | 'pill';
};

/**
 * A play control for one episode. Marks its card (`[data-episode-row]`) as
 * current (the lit room / the speaking line) while that episode is loaded,
 * and as playing while it plays.
 */
export default function FullPlayButton({ episode, look = 'row' }: Props) {
  const button = useRef<HTMLButtonElement>(null);
  const [resumeAt, setResumeAt] = useState(0);

  const isCurrent = useComputed(
    () => Boolean(episode) && episode!.id === currentEpisode.value?.id
  ).value;

  // Read again when it stops being current: it has just been played.
  useLayoutEffect(() => {
    startEngine();
    if (episode && look === 'pill') {
      setResumeAt(resumePoint(episode.id));
    }
  }, [episode, look, isCurrent]);

  const playing = isCurrent && isPlaying.value;

  useLayoutEffect(() => {
    const row = button.current?.closest<HTMLElement>('[data-episode-row]');
    row?.toggleAttribute('data-current', isCurrent);
    row?.toggleAttribute('data-playing', playing);
  });

  if (!episode) {
    return null;
  }

  if (look === 'pill') {
    const resume = !isCurrent && resumeAt > 0;
    return (
      <button
        class="button-primary"
        onClick={() => playEpisode(episode)}
        ref={button}
        type="button"
      >
        <PlayGlyph playing={playing} size={18} />
        <span>
          {playing
            ? 'Pause episode'
            : isCurrent && failure.value?.of === 'episode'
              ? 'Try again'
              : resume
                ? `Resume at ${formatClock(resumeAt)}`
                : 'Play episode'}
        </span>
      </button>
    );
  }

  return (
    <PlayToggle
      buttonRef={button}
      class={look === 'disc' ? 'stage-play' : 'row-play halo'}
      episode={episode}
      labelFor={(on) =>
        `${on ? 'Pause' : 'Play'} ${spokenEpisodeLabel(episode.episodeNumber)}: ${episode.title}`
      }
      onAir={look === 'row'}
      size={look === 'disc' ? 30 : 18}
    />
  );
}

// What an episode card (explorer/Card.astro) does wherever it is listed. It
// is here, not in a module of its own, because the home page's hero loads this
// one already: a chunk more and the explorer starts a round trip later, deaf
// to clicks until then.

/** The episode's playable slice, from its card (Card.astro writes it once). */
export function playableOf(li: HTMLElement): PlayableEpisode {
  const data = li.dataset;
  const title = li.querySelector('.xp-title a')!;
  return {
    audio: { src: data.audio!, type: data.audioType ?? 'audio/mpeg' },
    duration: Number(data.duration),
    episodeNumber: data.number,
    id: data.id!,
    image: data.thumb,
    slug: title.getAttribute('href')!.slice(1),
    title: title.textContent!.trim(),
    video: data.video
      ? { src: data.video, type: data.videoType ?? 'application/x-mpegURL' }
      : undefined
  } as PlayableEpisode;
}

/** A press on a card plays its episode, adds it to Up next or takes it out,
 * or, anywhere but on a control, goes to its page as its title does. */
function press(event: MouseEvent) {
  const target = event.target as Element;
  const li = target.closest<HTMLElement>('.xp-card');
  if (!li) {
    return;
  }
  if (target.closest('.xp-disc [data-static]')) {
    playEpisode(playableOf(li));
  } else if (target.closest('.xp-queue')) {
    const episode = playableOf(li);
    if (queue.value.some(({ id }) => id === episode.id)) {
      dequeue(episode.id);
    } else {
      enqueue(episode);
    }
  } else if (!target.closest('a, button') && getSelection()?.type !== 'Range') {
    // (With its modifier keys, so a new tab is still a new tab. Selecting a
    // card's text ends in a click too, and stays here.)
    li.querySelector('.xp-title a')!.dispatchEvent(
      new MouseEvent('click', event)
    );
  }
}

/**
 * Bring a list of cards to life: what a press does, whether each episode is in
 * Up next, and the live play control (pause, the on-air levels, buffering; it
 * marks its card current and playing) on the card whose episode is loaded.
 * Every other card's disc is plain markup until it is pressed. `changed` hears
 * which card is live, before its control is made. Returns how to stop.
 */
export function startCards(
  list: HTMLElement,
  changed: (live: HTMLElement | null) => void
): () => void {
  const cards = [...list.querySelectorAll<HTMLElement>('.xp-card')];
  list.addEventListener('click', press);
  const stopQueue = effect(() => {
    const ids = new Set(queue.value.map(({ id }) => id));
    for (const li of cards) {
      const button = li.querySelector<HTMLElement>('.xp-queue')!;
      const queued = ids.has(li.dataset.id!);
      button.setAttribute('aria-pressed', String(queued));
      button.title = queueTitle(queued);
    }
  });
  const byId = new Map(cards.map((li) => [li.dataset.id, li]));
  const playOf = (li: HTMLElement) => li.querySelector<HTMLElement>('.xp-disc')!;
  const resting = new Map<HTMLElement, Element>();
  let live: HTMLElement | null = null;
  const stop = effect(() => {
    const id = currentEpisode.value?.id;
    const li = (id && byId.get(id)) || null;
    if (li === live) {
      return;
    }
    untracked(() => {
      if (live) {
        const play = playOf(live);
        mount(null, play);
        play.append(resting.get(live)!);
        live.removeAttribute('data-current');
        live.removeAttribute('data-playing');
      }
      live = li;
      changed(li);
      if (li) {
        const play = playOf(li);
        const disc = play.querySelector('[data-static]');
        const focused = Boolean(disc) && disc === document.activeElement;
        if (disc) {
          resting.set(li, disc);
          disc.remove();
        }
        mount(<FullPlayButton episode={playableOf(li)} look="row" />, play);
        if (focused) {
          play.querySelector('button')?.focus({ preventScroll: true });
        }
      }
    });
  });
  return () => {
    stopQueue();
    stop();
    if (live) {
      mount(null, playOf(live));
    }
  };
}
