import { useSignal } from '@preact/signals';
import type { JSX } from 'preact';
import { useLayoutEffect } from 'preact/hooks';

import { embedCode } from '../../lib/embed';
import { formatClock, momentUrl } from '../../lib/moment';
import { CheckIcon, ClockIcon, CodeIcon, LinkIcon, ShareIcon } from '../icons';
import { canShare, copyText, openShareSheet } from '../share';
import { currentEpisode, currentTime, type PlayableEpisode } from '../state';
import { offered } from './linked';
import { resumePoint } from './position';

const ROW =
  'flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-row border-0 bg-transparent px-3 text-left text-md font-semibold whitespace-nowrap text-ink tabular-nums transition-colors hover:bg-raised focus-visible:outline-offset-[-2px]';

const DONE_MS = 2000;

/** Where this episode is now: playing, waiting on a link's moment, or as it was left. */
function placeIn(episode: PlayableEpisode) {
  const moment = offered.value;
  if (moment?.id === episode.id) {
    return moment.start;
  }
  return Math.floor(
    currentEpisode.value?.id === episode.id ? currentTime.value : resumePoint(episode.id)
  );
}

const showTitle = () =>
  document.querySelector('meta[property="og:site_name"]')?.getAttribute('content');

/**
 * Share the episode: its link, a player for another site, either of them at
 * the time it is at, or the system's share sheet.
 */
export default function ShareMenu({ episode }: { episode: PlayableEpisode }) {
  const open = useSignal(false);
  const sheet = useSignal(false);
  const said = useSignal<{ row: string; text: string } | null>(null);

  useLayoutEffect(() => {
    sheet.value = canShare();
  }, [sheet]);

  useLayoutEffect(() => {
    if (said.value) {
      const timer = setTimeout(() => (said.value = null), DONE_MS);
      return () => clearTimeout(timer);
    }
  }, [said, said.value]);

  // The clock is only read while the menu shows it.
  const at = open.value ? placeIn(episode) : 0;
  const url = (start?: number) =>
    momentUrl(
      new URL(`/${episode.slug ?? episode.episodeNumber}`, location.origin),
      start === undefined ? undefined : { start }
    );
  const copy = async (row: string, copied: string) => {
    const text = (await copyText(copied)) ? 'Copied' : 'Could not copy';
    said.value = { row, text };
  };
  const embed = (row: string, start?: number) =>
    void copy(
      row,
      embedCode(
        location.origin,
        { slug: episode.slug!, start },
        [episode.title, showTitle()].filter(Boolean).join(' - ')
      )
    );
  const share = async () => {
    if (!(await openShareSheet({ title: episode.title, url: url() }))) {
      said.value = { row: 'sheet', text: 'Could not share' };
    }
  };

  const row = (
    name: string,
    label: string,
    icon: JSX.Element,
    onClick: () => void
  ) => {
    const done = said.value?.row === name ? said.value.text : null;
    return (
      <button class={ROW} onClick={onClick} type="button">
        {done === 'Copied' ? <CheckIcon size={18} /> : icon}
        <span>{done ?? label}</span>
      </button>
    );
  };

  return (
    <>
      <button
        class="button-secondary anchor-name-[--stage-share]"
        popovertarget="stage-share"
        title="Share"
        type="button"
      >
        <ShareIcon size={18} />
        <span>Share</span>
      </button>
      <div
        class="m-auto overflow-visible border-0 bg-transparent p-0 text-text anchor-[--stage-share] supports-[anchor-name:--a]:inset-auto supports-[anchor-name:--a]:mx-0 supports-[anchor-name:--a]:my-2 supports-[anchor-name:--a]:[position-area:block-end_span-inline-end] try-flip-all"
        id="stage-share"
        onToggle={(event) =>
          (open.value = (event as unknown as ToggleEvent).newState === 'open')
        }
        popover="auto"
      >
        <div class="min-w-60 rounded-card border border-line bg-surface p-3 shadow-float">
          {row('link', 'Copy link', <LinkIcon size={18} />, () =>
            void copy('link', url())
          )}
          {at > 0 &&
            row('time', `Copy link at ${formatClock(at)}`, <ClockIcon size={18} />, () =>
              void copy('time', url(at))
            )}
          {episode.slug &&
            row('embed', 'Copy embed code', <CodeIcon size={18} />, () => embed('embed'))}
          {episode.slug &&
            at > 0 &&
            row(
              'embed-time',
              `Copy embed code at ${formatClock(at)}`,
              <CodeIcon size={18} />,
              () => embed('embed-time', at)
            )}
          {sheet.value &&
            row('sheet', 'Share with an app', <ShareIcon size={18} />, () => void share())}
        </div>
        <span class="sr-only" role="status">
          {said.value?.text === 'Copied'
            ? `${said.value.row.startsWith('embed') ? 'Embed code' : 'Link'} copied`
            : said.value?.text}
        </span>
      </div>
    </>
  );
}
