/** How long a seek into loaded media may take before it is asked for again. */
const LOST_MS = 1000;
const TRIES = 3;

/**
 * Ask again for a seek the browser lost. Linux WebKit loses them: one made
 * while it is still decoding its first frame (hls.js steps over a gap at a
 * stream's start) never ends, a spinner for good, and one made over another
 * can land where neither went.
 */
export function landSeeks(video: HTMLVideoElement) {
  let aim = 0;
  let from = 0;
  let tries = 0;
  let timer = 0;

  const again = () => {
    if (tries < TRIES) {
      tries += 1;
      video.currentTime = aim;
    }
  };
  const loaded = () => {
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= aim && aim < video.buffered.end(i)) {
        return true;
      }
    }
    return false;
  };
  const watch = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      if (!video.seeking || tries === TRIES) {
        return;
      }
      // Still downloading is not lost.
      if (loaded()) {
        again();
      }
      watch();
    }, LOST_MS);
  };

  video.addEventListener('seeking', () => {
    if (video.currentTime !== aim) {
      aim = video.currentTime;
      tries = 0;
    }
    from = performance.now();
    watch();
  });
  video.addEventListener('seeked', () => {
    // Over a newer seek: its own `seeked` is still to come.
    if (video.seeking) {
      return;
    }
    window.clearTimeout(timer);
    const played = ((performance.now() - from) / 1000) * video.playbackRate;
    if (video.currentTime < aim - 1 || video.currentTime > aim + 1 + played) {
      again();
    } else {
      tries = 0;
    }
  });
  video.addEventListener('emptied', () => window.clearTimeout(timer));
}
