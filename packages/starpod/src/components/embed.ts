/**
 * The embed player (pages/embed.astro). It runs inside other people's pages:
 * the address is untrusted, nothing plays or downloads media until Play, and
 * it never reads or saves where a listener is in an episode, so a clip on
 * someone's blog can't move their place on the show's own site.
 */
import type { TranscriptCue } from '../lib/cues';
import { readEmbedQuery, sitePath, stretchOf, type EmbedEpisode } from '../lib/embed';
import { formatClock } from '../lib/seek-chip.mjs';

const find = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;

const button = find<HTMLButtonElement>('.embed-play');
const seek = find<HTMLInputElement>('.embed-seek');
const audio = find<HTMLAudioElement>('audio');
const link = find<HTMLAnchorElement>('.embed-open');
const status = find('.embed-status');

/** What an arrow key moves by, in seconds, as on the site's own player. */
const ARROWS: Record<string, number> = { ArrowLeft: -5, ArrowDown: -5, ArrowRight: 5, ArrowUp: 5 };

async function read<T>(kind: 'cues' | 'embed', slug: string): Promise<T> {
  const response = await fetch(sitePath(`api/${kind}/${encodeURIComponent(slug)}.json`));
  if (!response.ok) {
    throw new Error(`${kind}: ${response.status}`);
  }
  return response.json();
}

function setUp(slug: string, episode: EmbedEpisode, stretch: ReturnType<typeof stretchOf>) {
  let { from, clip, at, to } = stretch;
  let cues: Array<TranscriptCue> = [];
  let shown: TranscriptCue | undefined;

  const draw = () => {
    seek.min = String(from);
    seek.max = String(to);
    seek.value = String(at);
    seek.disabled = !to;
    // The system's own controls can go back past a clip's start.
    seek.style.setProperty('--fill', `${to ? Math.max(0, (at - from) / (to - from)) * 100 : 0}%`);
    seek.setAttribute('aria-valuetext', formatClock(at) + (to ? ` of ${formatClock(to)}` : ''));
    find('.embed-time').textContent = to
      ? `${formatClock(at)} / ${formatClock(to)}`
      : formatClock(at);

    const second = Math.floor(at);
    link.href = sitePath(encodeURIComponent(slug)) + (second ? `?t=${second}` : '');
    link.firstElementChild!.textContent = second ? `Open at ${formatClock(second)}` : 'Open episode';

    if (cues.length) {
      // Links name whole seconds, so a line that starts within this one counts.
      const cue = cues.findLast(({ s }) => s < second + 1) ?? cues[0]!;
      if (cue !== shown) {
        shown = cue;
        const words = find<HTMLElement>('.embed-words');
        const [name, line] = words.children as unknown as [HTMLElement, HTMLElement];
        name.textContent = cue.n ?? '';
        line.textContent = cue.t;
        words.dataset.v = String(cue.v ?? '');
        words.hidden = false;
        words.scrollTop = 0;
        // Reached by Tab only when there is more of the line to scroll to.
        words.tabIndex = words.scrollHeight > words.clientHeight ? 0 : -1;
      }
    }
  };

  const go = (seconds: number) => {
    at = Math.min(Math.max(seconds, from), to);
    if (audio.readyState) {
      audio.currentTime = at;
    }
    draw();
  };

  const show = (playing: boolean) => {
    button.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    button.toggleAttribute('data-waiting', playing && audio.readyState < 3);
  };

  button.addEventListener('click', () => {
    if (!audio.paused) {
      audio.pause();
      return;
    }
    status.textContent = '';
    // The audio can be shorter than the feed says, and end before the clip.
    if (audio.ended || (to && at >= to - 0.5)) {
      go(from);
    }
    if (!audio.hasAttribute('src')) {
      audio.src = episode.audio;
    }
    // A refusal leaves the button on Play; a failed load is the error event's.
    audio.play().catch(() => {});
  });

  audio.addEventListener('loadedmetadata', () => {
    // The file can be shorter than the feed says. A clip that starts past its
    // end is the whole episode, and a place past its end is the start.
    if (from >= audio.duration) {
      from = 0;
      clip = false;
    }
    if (at >= audio.duration) {
      at = from;
    }
    if (Number.isFinite(audio.duration)) {
      to = clip ? Math.min(to, audio.duration) : audio.duration;
    }
    audio.currentTime = at;
    draw();
  });
  audio.addEventListener('timeupdate', () => {
    if (audio.seeking || !audio.readyState) {
      return;
    }
    at = audio.currentTime;
    if (clip && at >= to) {
      audio.pause();
      at = to;
    }
    draw();
  });
  audio.addEventListener('play', () => show(true));
  audio.addEventListener('waiting', () => show(true));
  audio.addEventListener('playing', () => show(true));
  audio.addEventListener('pause', () => show(false));
  audio.addEventListener('error', () => {
    // Without its source, the next press loads it afresh from the same place.
    audio.removeAttribute('src');
    audio.load();
    show(false);
    status.textContent = 'The audio didn’t load. Try again, or open the episode.';
  });

  seek.addEventListener('input', () => go(Number(seek.value)));
  seek.addEventListener('keydown', (event) => {
    const by = ARROWS[event.key];
    if (by && !event.altKey && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      go(at + by);
    }
  });
  // The episode's page is about to play the same thing.
  link.addEventListener('click', () => audio.pause());

  document.title = `${episode.title} - ${document.title}`;
  find('.embed-title').textContent = episode.title;
  const art = find<HTMLImageElement>('.embed-art img');
  art.src = episode.art;
  art.hidden = false;
  button.disabled = false;
  draw();

  return (loaded: Array<TranscriptCue>) => {
    cues = loaded.sort((a, b) => a.s - b.s);
    draw();
  };
}

async function start() {
  const query = readEmbedQuery(location.search);
  try {
    if (!query) {
      throw new Error('no episode in the address');
    }
    const episode = await read<EmbedEpisode>('embed', query.slug);
    const showWords = setUp(query.slug, episode, stretchOf(query, episode.duration));
    if (query.start !== undefined) {
      // The player is whole without the words.
      read<Array<TranscriptCue>>('cues', query.slug).then(showWords, () => {});
    }
  } catch {
    status.textContent = 'This episode isn’t available.';
  }
}

void start();
