import { useLayoutEffect, useState } from 'preact/hooks';

import { formatClock } from '../../lib/moment';
import { linked } from '../media/linked';
import PlayToggle from '../media/PlayToggle';
import { currentEpisode, type PlayableEpisode } from '../state';

type Props = { episode: PlayableEpisode };

/**
 * The episode bar's play button. While this episode is the one loaded, the
 * ring around it reads the media clock (`data-props-for="media-clock"`:
 * `--live-progress` and `--live-paused`, written on the ring alone) and
 * fills with playback, so the bar shows how far in you are without a
 * scrubber.
 *
 * The server never knows what is playing, so the first render matches its
 * markup and the real state follows right after mount (hydration keeps the
 * server's attributes).
 */
export default function BarPlay({ episode }: Props) {
  const [mounted, setMounted] = useState(false);
  // Settled as hydration completes, not after the next frame: a still page
  // in WebKit may not paint one for a while.
  useLayoutEffect(() => setMounted(true), []);
  const moment = mounted && linked.value?.id === episode.id ? linked.value : null;
  const from = moment?.phase === 'ready' ? ` from ${formatClock(moment.start)}` : '';
  const current = mounted && currentEpisode.value?.id === episode.id;

  return (
    <span
      class="ep-bar-ring grid size-10 flex-none place-items-center rounded-full"
      data-current={current ? '' : undefined}
      data-props-for={current ? 'media-clock' : undefined}
    >
      <PlayToggle
        class="ep-bar-play grid size-8.5 cursor-pointer place-items-center rounded-full text-on-ink active:scale-92"
        episode={episode}
        labelFor={(playing) =>
          mounted && playing ? 'Pause this episode' : `Play this episode${from}`
        }
        size={16}
      />
    </span>
  );
}
