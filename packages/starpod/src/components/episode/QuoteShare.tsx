import { useSignal } from '@preact/signals';
import type { RefObject } from 'preact';
import { useLayoutEffect, useRef } from 'preact/hooks';

import { momentUrl, readMoment } from '../../lib/moment';
import { CheckIcon, LinkIcon, ShareIcon } from '../icons';
import { loadCues } from '../media/cue-cache';
import { placeLeft } from '../media/linked';
import { canShare, copyText, openShareSheet } from '../share';
import { coarsePointer, lengthOf, type PlayableEpisode } from '../state';
import { openPreview } from './preview';
import { linesOf, quotedLines, quotedWords, quoteFrom, type Quote } from './quote';

type Props = { episode: PlayableEpisode; root: RefObject<HTMLElement> };

/** The hash a quote's link carries, which takes the reader to the words. */
const TRANSCRIPT = 'transcript';
const OFFER = 'Share this quote';
const DONE_MS = 2000;
/** Long enough for a drag of the selection's handles to pause. */
const SETTLE_MS = 200;
const QUOTE_MAX = 280;

function shortened(text: string) {
  if (text.length <= QUOTE_MAX) {
    return text;
  }
  const space = text.lastIndexOf(' ', QUOTE_MAX);
  return `${text.slice(0, space > 0 ? space : QUOTE_MAX)}…`;
}

/**
 * Mark the words a link quotes, open the transcript on them, and go there,
 * for as long as `page` is not aborted.
 */
function arrive(root: HTMLElement, page: AbortSignal, slug?: string) {
  const moment = readMoment(location.search);
  if (!moment || location.hash !== `#${TRANSCRIPT}`) {
    return;
  }
  const lines = linesOf(root);
  const quoted = quotedLines(lines, moment);
  const first = quoted[0]?.el;
  if (!first) {
    return;
  }
  quoted.forEach(({ el }) => el.setAttribute('data-quoted', ''));
  // In a long turn, the very words, once its timed lines are here.
  const found =
    slug && quoted.some(({ el }) => el.matches('[data-long]'))
      ? loadCues(slug).then((cues) => {
          const words = quoted.map((line) => quotedWords(lines, line, moment, cues));
          // The highlight is the document's: by now it can be another page's.
          if (!page.aborted && 'highlights' in CSS) {
            CSS.highlights.set('ep-quote', new Highlight(...words.filter((range) => range !== null)));
          }
          return words[0];
        })
      : Promise.resolve(null);
  const box = root.closest<HTMLElement>('.ep-clamp-box');
  if (box) {
    openPreview(box, false);
  }
  // Coming back goes to where the reader was, not to the quote. The router
  // could not, where that was in text still folded away.
  const place = placeLeft();
  // The page above still settles for a moment (fonts, the stage, groups of
  // turns taking their real height): stay there until it has, or until the
  // reader takes over.
  const over = new AbortController();
  const stop = () => over.abort();
  let words: Range | null | undefined;
  const aim = () => {
    if (place !== undefined) {
      scrollTo({ behavior: 'instant', top: place });
    } else if (words) {
      const { top } = words.getBoundingClientRect();
      scrollBy({ behavior: 'instant', top: top - innerHeight / 2 });
    } else {
      first.scrollIntoView({ behavior: 'instant', block: 'center' });
    }
  };
  const settling = new ResizeObserver(aim);
  over.signal.addEventListener('abort', () => settling.disconnect());
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    addEventListener(type, stop, { passive: true, signal: over.signal });
  }
  page.addEventListener('abort', stop, { signal: over.signal });
  aim();
  settling.observe(document.body);
  void found.then((range) => {
    words = range;
    if (words && !over.signal.aborted) {
      aim();
    }
    setTimeout(stop, 2000);
  });
}

/**
 * Share a quote from the transcript as a link that plays it. Selecting words
 * offers it under the selection, which stays the browser's own: nothing here
 * changes it or what it copies. One button also travels to whichever line the
 * pointer, a tap or the focus is on, so a line can be shared with no
 * selection at all. Both elements move about the server's markup, so what
 * they show is bound as signals and this never re-renders.
 */
export default function QuoteShare({ episode, root }: Props) {
  const pill = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const label = useSignal(OFFER);
  const status = useSignal('');
  const act = useRef<(from: 'pill' | 'line') => void>(() => {});

  useLayoutEffect(() => {
    const article = root.current;
    const offer = pill.current;
    const share = button.current;
    if (!article || !offer || !share || !article.querySelector('[data-seek]')) {
      return;
    }
    const life = new AbortController();
    const { signal } = life;
    arrive(article, signal, episode.slug);
    let selected: Range | null = null;
    let line: HTMLElement | null = null;
    // The pointer is down: on the page a selection may be being drawn, and on
    // the offer some browsers drop the selection before the click.
    let pressed = false;
    // Escape put the offer away: it stays away until the selection changes.
    let dismissed = false;
    let settle = 0;
    let done = 0;

    const times = async () => (episode.slug ? loadCues(episode.slug) : []);
    const hide = () => {
      selected = null;
      if (offer.matches(':popover-open')) {
        offer.hidePopover();
      }
    };

    /** Under the end of the selection, or over its start when that is off screen. */
    const place = (range: Range) => {
      const rects = range.getClientRects();
      const last = rects[rects.length - 1] ?? range.getBoundingClientRect();
      const first = rects[0] ?? last;
      const { height, width } = offer.getBoundingClientRect();
      const below = last.bottom + 8;
      const top = below + height + 8 > innerHeight ? first.top - height - 8 : below;
      const left = Math.min(last.right - width / 2, innerWidth - width - 8);
      offer.style.left = `${Math.max(8, left) + scrollX}px`;
      offer.style.top = `${Math.max(8, top) + scrollY}px`;
    };

    const read = () => {
      if (dismissed) {
        return;
      }
      const selection = getSelection();
      const range =
        selection && !selection.isCollapsed && selection.rangeCount
          ? selection.getRangeAt(0)
          : null;
      if (
        !range ||
        !article.contains(range.commonAncestorContainer) ||
        !quoteFrom(article, range)
      ) {
        // Tabbing to the offer can drop the selection; it still holds its own.
        if (!offer.contains(document.activeElement)) {
          hide();
        }
        return;
      }
      void times();
      selected = range.cloneRange();
      if (offer.matches(':popover-open')) {
        place(range);
        return;
      }
      // Next in the tab order after the words, and outside them.
      const end = range.endContainer;
      const last = (end instanceof Element ? end : end.parentElement)?.closest('p, li');
      last?.after(offer);
      offer.showPopover();
      place(range);
    };
    const later = () => {
      clearTimeout(settle);
      settle = window.setTimeout(() => !pressed && read(), SETTLE_MS);
    };

    document.addEventListener(
      'selectionchange',
      () => {
        dismissed = false;
        later();
      },
      { signal }
    );
    document.addEventListener('pointerdown', () => (pressed = true), { signal });
    for (const type of ['pointerup', 'pointercancel']) {
      document.addEventListener(
        type,
        () => {
          pressed = false;
          later();
        },
        { signal }
      );
    }
    document.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape') {
          dismissed = true;
          hide();
        }
      },
      { signal }
    );
    offer.addEventListener('focusout', later, { signal });
    // Keeps the selection, and its highlight, through the click.
    offer.addEventListener('mousedown', (event) => event.preventDefault(), { signal });

    const visit = (event: Event) => {
      const next = (event.target as Element).closest<HTMLElement>('.ep-turn, p, li');
      if (
        !next ||
        next === line ||
        pressed ||
        share === document.activeElement ||
        !next.querySelector('[data-seek]') ||
        !(getSelection()?.isCollapsed ?? true)
      ) {
        return;
      }
      void times();
      line?.removeAttribute('data-shareable');
      line = next;
      line.setAttribute('data-shareable', '');
      share.removeAttribute('data-done');
      share.hidden = false;
      line.append(share);
    };
    for (const type of ['pointerover', 'focusin', 'click']) {
      article.addEventListener(type, visit, { signal });
    }

    const send = async ({ moment, text }: Quote) => {
      const quote = `“${shortened(text)}”`;
      const url = momentUrl(
        new URL(`/${episode.slug ?? episode.episodeNumber}`, location.origin),
        moment,
        TRANSCRIPT
      );
      if (
        coarsePointer.peek() &&
        canShare() &&
        (await openShareSheet({ text: quote, title: episode.title, url }))
      ) {
        return null;
      }
      return copyText(`${quote}\n${url}`);
    };

    // Words selected before this started made their event unheard.
    later();

    act.current = async (from) => {
      let range = selected;
      if (from === 'line' && line) {
        range = document.createRange();
        range.selectNodeContents(line);
      }
      // Without its times, words inside a long turn would play all of it.
      const quote = range && quoteFrom(article, range, await times(), lengthOf(episode));
      const copied = quote ? await send(quote) : null;
      if (copied === null || signal.aborted) {
        return;
      }
      status.value = copied ? 'Quote and link copied' : 'Could not copy the quote';
      const shown = from === 'line' ? share : offer;
      shown.toggleAttribute('data-done', copied);
      if (from === 'pill') {
        label.value = copied ? 'Copied' : 'Could not copy';
      }
      clearTimeout(done);
      done = window.setTimeout(() => {
        shown.removeAttribute('data-done');
        label.value = OFFER;
        status.value = '';
      }, DONE_MS);
    };

    return () => {
      life.abort();
      clearTimeout(settle);
      clearTimeout(done);
    };
  }, [episode, label, root, status]);

  return (
    <>
      <div
        class="ep-quote absolute inset-auto m-0 overflow-visible border-0 bg-transparent p-0 select-none"
        popover="manual"
        ref={pill}
      >
        <button
          class="button-primary group gap-2 px-4 py-2.5 text-sm shadow-float"
          onClick={() => act.current('pill')}
          type="button"
        >
          <ShareIcon size={16} />
          <span>{label}</span>
        </button>
      </div>
      <button
        aria-label="Share this line"
        class="ep-share icon-button group select-none"
        hidden
        onClick={() => act.current('line')}
        ref={button}
        title="Share this line"
        type="button"
      >
        <LinkIcon class="group-data-done:hidden" size={16} />
        <CheckIcon class="hidden group-data-done:block" size={16} />
      </button>
      {/* At the top: at the end of a folded transcript it would stretch the
          page by all the lines folded away. */}
      <span class="sr-only top-0" role="status">
        {status}
      </span>
    </>
  );
}
