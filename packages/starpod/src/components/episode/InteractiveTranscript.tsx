import type { ComponentChildren, ComponentType, JSX } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';

import { currentEpisode, seekToEpisode } from '../state';
import LiveTurn from './LiveTurn';
import type { QuoteShareProps } from './QuoteShare';
import SpeakerCard, { type Speaker } from './SpeakerCard';

type Props = {
  episode: NonNullable<(typeof currentEpisode)['value']>;
  children: ComponentChildren;
  /** The episode's people, by the name the transcript gives them. */
  speakers?: Record<string, Speaker>;
};

/**
 * Sharing quotes, loaded once the transcript is within a screen of the
 * viewport, so that it is here before it is wanted. A line that is pointed at,
 * tapped or focused before then is kept for it.
 */
function QuotesInView(props: QuoteShareProps) {
  const [loaded, setLoaded] = useState<{ QuoteShare: ComponentType<QuoteShareProps> }>();
  const last = useRef<Element>(null);
  const { root } = props;

  useLayoutEffect(() => {
    const article = root.current!;
    const waiting = new AbortController();
    for (const type of ['pointerover', 'focusin', 'click']) {
      article.addEventListener(type, (event) => (last.current = event.target as Element), {
        signal: waiting.signal
      });
    }
    const near = new IntersectionObserver(
      ([entry]) => {
        if (entry!.isIntersecting) {
          near.disconnect();
          // Without it the transcript still reads, seeks and copies.
          import('./QuoteShare').then(
            (module) => {
              waiting.abort();
              setLoaded(module);
            },
            () => waiting.abort()
          );
        }
      },
      { rootMargin: '100% 0px' }
    );
    near.observe(article);
    return () => {
      near.disconnect();
      waiting.abort();
    };
  }, [root]);

  return loaded ? <loaded.QuoteShare {...props} last={last} /> : null;
}

/**
 * Wraps a server-rendered transcript and makes its timestamp buttons seek the
 * player: a markdown one (chips injected by the `rehype-transcript-timestamps`
 * plugin) or a feed one (`Transcript`).
 *
 * The turns are rendered by Astro and passed in as children, so a single
 * delegated click handler on the container drives every `[data-seek]` button
 * rather than hydrating each one.
 */
export default function InteractiveTranscript({
  episode,
  children,
  speakers = {}
}: Props) {
  const root = useRef<HTMLElement>(null);

  function handleClick(event: JSX.TargetedMouseEvent<HTMLElement>) {
    const button = (event.target as HTMLElement).closest('[data-seek]');
    if (!button) {
      return;
    }

    const seconds = Number(button.getAttribute('data-seek'));
    if (Number.isFinite(seconds)) {
      seekToEpisode(episode, seconds);
    }
  }

  return (
    <article
      class="transcript text-xl leading-relaxed wrap-anywhere text-text"
      data-clamped
      data-props-for="truncated"
      data-props-to=".transcript-section"
      onClick={handleClick}
      ref={root}
    >
      {children}
      <LiveTurn episode={episode} root={root} />
      {Object.keys(speakers).length > 0 && (
        <SpeakerCard root={root} speakers={speakers} />
      )}
      {/* Last: it arrives late, and is put after whatever is here. */}
      <QuotesInView episode={episode} root={root} />
    </article>
  );
}
