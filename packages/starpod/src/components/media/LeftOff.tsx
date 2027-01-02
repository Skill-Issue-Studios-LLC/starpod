import type { LeftOff as Passage } from '../../lib/left-off';
import { formatClock } from '../../utils/playable';
import { seekToEpisode, type PlayableEpisode } from '../state';

const VOICES = [
  'font-voice-0 font-extrabold uppercase leading-none text-voice-0 font-stretch-[74%]',
  'font-voice-1 leading-snug text-voice-1'
];
const NO_VOICE = 'font-semibold leading-snug text-ink';

const ACTION =
  'cursor-pointer rounded-full border-0 bg-transparent py-2.5 text-sm transition-colors hover:text-ink';

/**
 * The live script for a listener back after a break: the last thing they
 * heard, in the voice that said it, and the way back in.
 */
export default function LeftOff({ episode, passage }: { episode: PlayableEpisode; passage: Passage }) {
  const { at, lines } = passage;
  // The buttons leave with the passage once it plays: focus goes on to Pause.
  const playFrom = (seconds: number) => (event: MouseEvent) => {
    (event.currentTarget as Element)
      .closest('[data-stage]')
      ?.querySelector<HTMLElement>('.stage-actions button')
      ?.focus({ preventScroll: true });
    seekToEpisode(episode, seconds);
  };
  const long = lines.reduce((sum, line) => sum + line.t.length, 0) > 110;
  return (
    <div
      aria-labelledby="left-off-label"
      class="script script-left-off"
      data-loaded=""
      data-long={long ? '' : undefined}
      data-state="left-off"
      role="group"
    >
      <p class="m-0 truncate text-sm font-semibold text-muted tabular-nums" id="left-off-label">
        Where you left off · {formatClock(at)}
        {lines[0]!.n && ` · ${lines[0]!.n}`}
      </p>
      {lines.map((line, index) => (
        <p class="m-0" key={index}>
          {index > 0 && line.n && (
            <span class="mb-0.5 block text-xs font-semibold text-muted">{line.n}</span>
          )}
          <span class={`script-left-off-text block text-balance ${VOICES[line.v ?? -1] ?? NO_VOICE}`}>
            {line.t}
          </span>
        </p>
      ))}
      <p class="m-0 flex items-center gap-4">
        <button
          class={`${ACTION} px-0 font-demibold text-accent-ink underline underline-offset-3`}
          onClick={playFrom(at)}
          type="button"
        >
          Pick up here
        </button>
        <button
          class={`${ACTION} px-1 font-medium text-muted`}
          onClick={playFrom(0)}
          type="button"
        >
          Start over
        </button>
      </p>
    </div>
  );
}
