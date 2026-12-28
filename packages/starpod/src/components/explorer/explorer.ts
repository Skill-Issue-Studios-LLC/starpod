/**
 * The home page's explorer: search, filter, sort and re-view the whole
 * archive in the browser. Every episode is already in the page; this only
 * decides which cards show, in what order and in which layout, and carries
 * the cards on screen to their new places with PropFLIP.
 *
 * - Only cards near the viewport are measured and flipped (an
 *   IntersectionObserver keeps that set), so the cost of a change doesn't
 *   grow with the archive, and `content-visibility` keeps skipping the rest.
 * - A card flips as parts: its artwork scales (it is square in every
 *   layout, so it never squishes), its text block only travels, and when
 *   the text block changes width its re-wrapped lines fade in at the
 *   destination instead of being stretched.
 * - Cards that leave fade out where they stood, out of the flow; cards that
 *   arrive come in with `@starting-style`; cards that slide into view from
 *   far away rise in.
 * - Everything is interruptible: a flip starts from the pixels on screen.
 *
 * State lives in the URL hash (see ./query.ts), so other pages can link
 * into a filtered archive and back/forward steps through the changes.
 */
import { navigate } from 'astro:transitions/client';
import {
  flip,
  onFlip,
  registerFlipTargets,
  reducedMotion,
  slomo,
  type FlipRect
} from '../../motion/propflip';
import { readPosition } from '../media/position';
import { currentEpisode, savedPlace } from '../state';
import { pageTransition } from '../transition-clicks';
import { startCards } from '../FullPlayButton';
import { effect, untracked } from '@preact/signals';
import {
  compare,
  DEFAULT_STATE,
  inProgress,
  ALL,
  isFiltered,
  isStateHash,
  matches,
  parseOpen,
  parseState,
  toHash,
  type ExplorerEntry,
  type ExplorerState
} from './query';

interface Card {
  entry: ExplorerEntry;
  li: HTMLElement;
  art: HTMLElement;
  body: HTMLElement;
  play: HTMLElement;
  detail: HTMLElement;
}

/** The grid's sizes in one layout: its columns, and from one row's top to
 * the next's. */
interface Grid {
  span: number;
  pitch: number;
}

/** Milliseconds between one card and the next in a cascade, and its cap. */
const STEP = 16;
const MAX_DELAY = 240;
/** When a card in the archive has all but arrived (explorer.css: its
 * flight eases out over 550ms, 97% of the way by half of it). */
const ARRIVED_MS = 280;
/** When a card the sidebar carries has nearly arrived (the column glides on
 * the same clock, so its text may come back sooner). */
const CARRIED_MS = 140;
/** How long a card leaving the cut takes to clear its text (explorer.css). */
const LEAVE_MS = 120;
// Where the reading order can follow `order`, a sort only restyles the
// cards; elsewhere the cards move in the DOM so keyboard and screen readers
// meet them in the order they are shown.
const READING_FLOW =
  typeof CSS !== 'undefined' && CSS.supports('reading-flow', 'grid-order');
// Only the cards around the viewport are boxes in the archive's grid (see
// "The window" below). Where find in page can't open a parked block
// (hidden until found), or a parked block can't lay its cards on the grid's
// own tracks, every card stays in the grid.
const WINDOWING =
  typeof CSS !== 'undefined' &&
  'onbeforematch' in HTMLElement.prototype &&
  CSS.supports('grid-template-rows', 'subgrid');
// A card the shell glides keeps its containment and widens its clip (see
// `fly`), where the browser has a clip to widen.
const GLIDE_CLIP =
  typeof CSS !== 'undefined' && CSS.supports('overflow-clip-margin', '1px');

/** The archive's sizes when it was last live, and what they depend on. */
let lastSize: { key: string; width: string; bar: string } | undefined;
const sizeKey = () =>
  `${innerWidth} ${document.documentElement.dataset.rail ?? ''}`;

// Is the visitor coming back to this page (a reload, Back or Forward), with
// its scroll restored, rather than arriving at it?
let returning = false;
// Where the page was scrolled to then. Taken as Back or Forward is heard: a
// page left while still arriving can write its own scroll over it.
let restored: number | undefined;
if (typeof document !== 'undefined') {
  const [loaded] = performance.getEntriesByType(
    'navigation'
  ) as Array<PerformanceNavigationTiming>;
  restored = history.state?.scrollY;
  // (First loaded by a move from another page: only one come back to has a
  // scroll already.)
  returning =
    loaded !== undefined &&
    (new URL(loaded.name).pathname === location.pathname
      ? loaded.type !== 'navigate'
      : Boolean(restored));
  addEventListener('popstate', (event) => {
    if (event.state) {
      restored = event.state.scrollY;
    }
  });
  document.addEventListener('astro:before-swap', (event) => {
    returning =
      (event as Event & { navigationType?: string }).navigationType ===
      'traverse';
  });
}

// Coming home as wide as the archive last was, it arrives sized: the router
// lays the incoming page out once (to restore its scroll), and that is the
// archive's only layout before the morph home is captured.
if (typeof document !== 'undefined') {
  document.addEventListener('astro:before-swap', (event) => {
    const explorer = (
      event as Event & { newDocument?: Document }
    ).newDocument?.querySelector<HTMLElement>('[data-explorer]');
    if (!explorer || lastSize?.key !== sizeKey()) {
      return;
    }
    explorer.style.setProperty('--xp-bar-h', lastSize.bar);
    explorer
      .querySelectorAll<HTMLElement>('.xp-stage, .xp-list')
      .forEach((el) => el.style.setProperty('--xp-w', lastSize!.width));
    explorer.querySelector('.xp-stage')?.setAttribute('data-sized', '');
  });
}

/** The page of the episode named by an address from when episodes opened over
 * the archive (`#open=<slug>`). */
function oldAddress(root: HTMLElement) {
  const slug = parseOpen(location.hash);
  return slug
    ? root.querySelector<HTMLAnchorElement>(
        `.xp-title a[href="/${CSS.escape(slug)}"]`
      )?.href
    : undefined;
}

/** Goes there by the router when an episode is loaded, so it plays on. A page
 * just opened has none, and may be too new for the router. */
function leaveFor(page: string) {
  if (currentEpisode.peek()) {
    void navigate(page, { history: 'replace' });
  } else {
    location.replace(page);
  }
}

export function startExplorer() {
  const found = document.querySelector<HTMLElement>('[data-explorer]');
  if (!found || found.dataset.live !== undefined) {
    return;
  }
  const episode = oldAddress(found);
  if (episode) {
    leaveFor(episode);
    return;
  }
  const root: HTMLElement = found;
  root.dataset.live = '';

  const list = root.querySelector<HTMLElement>('.xp-list')!;
  const stage = root.querySelector<HTMLElement>('.xp-stage')!;
  const form = root.querySelector<HTMLFormElement>('.xp-bar-in')!;
  const bar = root.querySelector<HTMLElement>('[data-xp-bar]')!;
  const status = root.querySelector<HTMLElement>('[data-xp-status]')!;
  const empty = root.querySelector<HTMLElement>('[data-xp-empty]')!;
  const shownCount = root.querySelector('[data-xp-shown]')!;
  const ofTotal = root.querySelector<HTMLElement>('[data-xp-of]')!;
  const progressButton =
    form.querySelector<HTMLButtonElement>('[data-xp-progress]')!;
  const search = form.elements.namedItem('q') as HTMLInputElement;
  const lifetime = new AbortController();
  const { signal } = lifetime;

  // A pointer resting on the page as it arrives (a reload, or back from an
  // episode) is not a hover yet: the browser applies :hover a beat later on
  // its own (with pointerover, never pointermove), and the card under it
  // would start to grow by itself. Cards answer the pointer once it moves.
  root.dataset.still = '';
  const moved = () => {
    delete root.dataset.still;
    removeEventListener('pointermove', moved);
  };
  addEventListener('pointermove', moved, { signal, passive: true });

  // Everyone on the show, from the With menu: a search finds them by name.
  const everyone = new Map<string, string>();
  for (const option of form.querySelectorAll('#xp-people .xp-option')) {
    const id = option.querySelector('input')!.value;
    if (id) {
      everyone.set(
        id,
        option.querySelector('span:not([class])')!.textContent!.trim()
      );
    }
  }

  const cards: Array<Card> = [...list.children].map((node) => {
    const li = node as HTMLElement;
    const people = li.dataset.people
      ? li.dataset.people.split(' ').map(decodeURIComponent)
      : [];
    const part = <T extends HTMLElement>(selector: string) =>
      li.querySelector<T>(selector)!;
    let text: string | undefined;
    return {
      entry: {
        index: Number(li.dataset.index),
        duration: Number(li.dataset.duration),
        people,
        position: 0,
        // Read from the card when a search first needs it, not on arrival
        // (coming home, the explorer starts inside the morph).
        get text() {
          return (text ??= [
            part('.xp-facts').textContent,
            part('.xp-title').textContent,
            part('.xp-desc').textContent,
            ...people.map((id) => everyone.get(id))
          ]
            .join(' ')
            .replace(/\s+/g, ' '));
        },
        video: li.dataset.video !== undefined,
        year: li.dataset.year ?? ''
      },
      li,
      art: part('.xp-art'),
      body: part('.xp-text'),
      play: part('.xp-play'),
      detail: part('.xp-detail')
    };
  });
  const cardOf = new Map<Element, Card>(cards.map((card) => [card.li, card]));

  /** A year or person the menus don't offer is no filter at all (a stale
   * link, or people when no episode names anyone). */
  function known(next: ExplorerState): ExplorerState {
    const offered = (name: 'year' | 'guest') => {
      const field = form.elements.namedItem(name) as RadioNodeList | null;
      return new Set(
        field
          ? [...field].map((input) => (input as HTMLInputElement).value)
          : []
      );
    };
    return {
      ...next,
      year: offered('year').has(next.year) ? next.year : '',
      guest: offered('guest').has(next.guest) ? next.guest : ''
    };
  }

  // A hash that isn't the explorer's (a skip link's) leaves the whole archive.
  let state = known(
    parseState(isStateHash(location.hash) ? location.hash : '')
  );
  // The page arrives newest first.
  let order = cards;
  let sorted: ExplorerState['sort'] = 'newest';
  // The stage's width, as last measured.
  let width = '';
  /** The explorer's own width, unrounded: its container queries read it. */
  let rootWidth = 0;
  // While the explorer runs a flip of its own, its listener adds the cascade.
  let mine = false;
  // The view the archive was in when the change began (its text's look),
  // and where the stage was once it had changed.
  let fromView = 'grid';
  let stageAt: DOMRect | null = null;
  let scale = 1;

  /* ---------- What is on screen ---------- */

  const near = new Set<Card>();
  const watcher = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        const card = cardOf.get(target)!;
        if (isIntersecting) {
          near.add(card);
        } else {
          near.delete(card);
        }
      }
    },
    { rootMargin: '25% 0px' }
  );
  cards.forEach((card) => watcher.observe(card.li));

  // How much of the stuck toolbar is cut away (on a phone on its side, all
  // but its first row: explorer.css), read with its size.
  let cut = 0;

  /** The line under the sticky toolbar: cards above it are out of sight. */
  function fold() {
    return bar.getBoundingClientRect().bottom - cut;
  }

  /** Shown cards whose box is in the viewport now, found by bisection. */
  function onScreen() {
    const shown = order.filter(
      (card) => !card.li.hidden && card.li.parentElement === list
    );
    const top = fold();
    let lo = 0;
    let hi = shown.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (shown[mid]!.li.getBoundingClientRect().bottom <= top) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    const seen: Array<Card> = [];
    for (const card of shown.slice(lo)) {
      const box = card.li.getBoundingClientRect();
      if (box.top >= innerHeight) {
        break;
      }
      seen.push(card);
    }
    return seen;
  }

  const parts = (card: Card) => [card.art, card.body, card.play];

  /* ---------- The window ----------
     Every card box in the grid costs each frame that changes anything on
     the page (the compositor's layerizing walks them all, rendered or
     skipped) and every relayout of the grid. So only the cards around the
     viewport are grid items. The rest wait in two parked blocks, one before
     them and one after: each is one box spanning exactly the rows its cards
     would take (every row is the same height), with its cards laid on the
     same tracks inside (subgrid) and hidden until found, so find in page
     opens a block where the match would be and the window moves there. The
     window follows the scroll, and every change re-windows around the card
     it keeps in place. The HTML still holds every card in the grid. */

  const parked = (where: 'above' | 'below') => {
    const block = document.createElement('li');
    block.className = 'xp-park';
    block.dataset[where] = '';
    block.dataset.empty = '';
    block.setAttribute('role', 'none');
    block.setAttribute('hidden', 'until-found');
    return block;
  };
  const above = parked('above');
  const below = parked('below');
  // Shown cards [from, to) in display order are in the grid.
  let win = { from: 0, to: Infinity };
  let windowed = false;
  // The grid's columns and its row pitch, read from style (no layout).
  let span = 1;
  let pitch = 0;

  const inGrid = (card: Card) => card.li.parentElement === list;

  // Right after a change, reading them lays the page out (the grid answers to
  // a container's width) with the cards of the window it had, only for the
  // new window to lay it out again. So they are kept, for each layout at each
  // size, and read ahead of time for the ones a click away.
  const grids = new Map<string, Grid>();
  const layoutKey = (view = list.dataset.view) =>
    [view, rootWidth, innerWidth, innerHeight].join();

  function gridOf(el: HTMLElement): Grid {
    const style = getComputedStyle(el);
    return {
      pitch: parseFloat(style.gridAutoRows) + (parseFloat(style.rowGap) || 0),
      span: parseInt(style.getPropertyValue('--xp-span'), 10) || 1
    };
  }

  function metrics() {
    const key = layoutKey();
    const grid = grids.get(key) ?? gridOf(list);
    grids.set(key, grid);
    ({ span, pitch } = grid);
    return pitch > 0;
  }

  /** Read the grid's sizes in both views, off an empty one that is gone again
   * before anything paints. */
  function foresee() {
    const trial = root.cloneNode() as HTMLElement;
    const ground = stage.cloneNode() as HTMLElement;
    const grid = list.cloneNode() as HTMLElement;
    trial.style.cssText += `position: absolute; visibility: hidden; width: ${rootWidth}px;`;
    ground.append(grid);
    trial.append(ground);
    root.after(trial);
    for (const view of ['grid', 'list']) {
      grid.dataset.view = view;
      grids.set(layoutKey(view), gridOf(grid));
    }
    trial.remove();
  }
  let foreseeing = 0;
  function foreseeSoon() {
    grids.clear();
    clearTimeout(foreseeing);
    // (Once a resize or a glide is over.)
    foreseeing = window.setTimeout(foresee, 700);
  }

  /** Rows above and below the viewport the window keeps. */
  const margin = () => Math.max(2, Math.ceil(innerHeight / pitch));

  /** The rows in the viewport now, or once the list is `shift` further down
   * it (one layout read). */
  // The first row whose top is in the viewport, and where: noted with every
  // read of the rows in view (no read of its own), so a resize can hold it.
  let seenRow: { row: number; y: number; span: number } | null = null;
  function viewRows(shift = 0, at?: number) {
    const top = (at ?? list.getBoundingClientRect().top) + shift;
    const row = Math.max(0, Math.ceil(-top / pitch));
    seenRow = { row, y: top + row * pitch, span };
    return [
      Math.max(0, Math.floor(-top / pitch)),
      Math.max(0, Math.floor((innerHeight - top) / pitch))
    ] as const;
  }

  /**
   * The window around a card: the viewport it will be in (its top at `y`,
   * or centered) and a screen either side, as following the scroll keeps,
   * so the window that settles after a change is the one it made.
   */
  function rowsAround(card: Card, y?: number) {
    const shown = order.filter((other) => !other.li.hidden);
    const row = Math.floor(Math.max(0, shown.indexOf(card)) / span);
    const at =
      y === undefined
        ? (innerHeight - pitch) / 2
        : Math.min(Math.max(y, 0), innerHeight);
    const reach = margin();
    return [
      row - Math.ceil(at / pitch) - reach,
      row + Math.ceil((innerHeight - at) / pitch) + reach
    ] as const;
  }

  /**
   * Put the shown cards in rows `first` to `last` in the grid and the rest
   * in the parked blocks. `keep` stays in the grid wherever it falls (the
   * focused card, cards in flight, the card named for a view transition).
   */
  function partition(
    first: number,
    last: number,
    keep = new Set<Card>(),
    linger = new Set<Card>()
  ) {
    const shown = order.filter((card) => !card.li.hidden);
    const rows = Math.ceil(shown.length / span);
    first = Math.max(0, Math.min(first, rows - 1));
    last = Math.max(first, Math.min(last, rows - 1));
    for (const card of keep) {
      if (card.li.hidden || card.li.dataset.away !== undefined) {
        continue;
      }
      const row = Math.floor(shown.indexOf(card) / span);
      first = Math.min(first, row);
      last = Math.max(last, row);
    }
    const from = rows ? first * span : 0;
    const to = rows ? Math.min(shown.length, (last + 1) * span) : 0;
    win = { from, to };
    above.style.setProperty('--xp-rows', String(rows ? first : 0));
    below.style.setProperty('--xp-rows', String(rows ? rows - last - 1 : 0));
    above.toggleAttribute('data-empty', !rows || first === 0);
    below.toggleAttribute('data-empty', !rows || last >= rows - 1);
    // Find in page may have opened one; the window has moved there now.
    for (const block of [above, below]) {
      if (block.getAttribute('hidden') !== 'until-found') {
        block.setAttribute('hidden', 'until-found');
      }
    }
    const grid = shown.slice(from, to);
    shown.forEach((card, i) => {
      if (i >= from && i < to) {
        fade(card, false);
        return;
      }
      // A card on screen whose new place is out of the window fades out
      // where it stood, and waits in the grid until it has.
      if (linger.has(card) && inGrid(card)) {
        fade(card, true);
      }
    });
    // Assistive technology meets only the window: it says where each card
    // is in the whole cut.
    grid.forEach((card, i) => {
      card.li.setAttribute('aria-posinset', String(from + i + 1));
      card.li.setAttribute('aria-setsize', String(shown.length));
    });
    // Cards go where they show: in the grid's DOM order (it is the reading
    // order where `order` isn't, and the order until a sort sets it) and
    // the blocks' (the order a block lays its cards out in, should find in
    // page open it). Only cards out of place move (a moved card is laid out
    // afresh and rebound by everything that observes it): each run is laid
    // past whatever else is in its parent, which moves elsewhere or stays.
    // (Cards hidden or fading out where they stood keep their DOM place.)
    const lay = (parent: Element, start: Element | null, run: Array<Card>) => {
      const members = new Set<Element>(run.map((card) => card.li));
      const next = (el: Element | null) => {
        let sibling = el ? el.nextElementSibling : parent.firstElementChild;
        while (sibling && !members.has(sibling)) {
          sibling = sibling.nextElementSibling;
        }
        return sibling;
      };
      let previous = start;
      for (const card of run) {
        if (next(previous) !== card.li) {
          if (previous) {
            previous.after(card.li);
          } else {
            parent.prepend(card.li);
          }
        }
        previous = card.li;
      }
    };
    // (A card fading out where it stood parks once it has.)
    const parks = (card: Card) => card.li.dataset.away === undefined;
    lay(list, above, grid);
    lay(above, null, shown.slice(0, from).filter(parks));
    lay(below, null, shown.slice(to).filter(parks));
  }

  /** Move the window to the viewport, if it is getting near an edge. */
  function follow(force = false) {
    if (!windowed || !metrics()) {
      return;
    }
    const [top, bottom] = viewRows();
    const reach = margin();
    const first = Math.floor(win.from / span);
    const last = Math.ceil(win.to / span) - 1;
    if (!force && top - first >= reach / 2 && last - bottom >= reach / 2) {
      return;
    }
    partition(top - reach, bottom + reach, kept());
  }

  /** Cards the window keeps wherever they fall. */
  function kept() {
    const keep = new Set<Card>([...flying.keys()].map((li) => cardOf.get(li)!));
    // The focused card, and the card named for a view transition (coming
    // back from its episode, it flies home), stay in the grid.
    for (const li of [
      document.activeElement?.closest<HTMLElement>('.xp-card'),
      list.querySelector<HTMLElement>('.xp-card[data-vt-named]')
    ]) {
      if (li && cardOf.has(li)) {
        keep.add(cardOf.get(li)!);
      }
    }
    return keep;
  }

  let following = 0;
  const followSoon = () => {
    if (!following) {
      following = requestAnimationFrame(() => {
        following = 0;
        follow();
      });
    }
  };

  /**
   * Start windowing, once the grid's rows have a size. The first partition
   * parks most of the archive, so it waits for idle time, and for any view
   * transition (the morph home) to end: moving the cards under one shifts
   * the page in WebKit, and would cost the morph its frames anywhere.
   */
  let starting: (() => void) | null = null;
  function startWindow() {
    if (windowed || !WINDOWING || starting) {
      return;
    }
    const begin = () => {
      starting = null;
      if (windowed || !metrics()) {
        return;
      }
      list.prepend(above);
      list.append(below);
      windowed = true;
      follow(true);
    };
    const wait = () => {
      const transition = pageTransition();
      if (transition) {
        let stopped = false;
        starting = () => (stopped = true);
        const ended = () => stopped || wait();
        transition.finished.then(ended, ended);
      } else if (typeof requestIdleCallback === 'function') {
        const idle = requestIdleCallback(begin, { timeout: 1000 });
        starting = () => cancelIdleCallback(idle);
      } else {
        const timer = window.setTimeout(begin, 50);
        starting = () => clearTimeout(timer);
      }
    };
    wait();
  }

  /**
   * Re-window after a change: around `card` (the one holding the reader's
   * place), around the top of the results (`null`), or around the viewport
   * (left out). `y` is where that card's top will be in the viewport, if not
   * centered; `shift` is how much further down the list will be than
   * `listTop`, around the viewport. `linger` were on screen: those whose
   * place is now out of the window fade out where they stood.
   */
  function reWindow(
    card?: Card | null,
    linger?: Set<Card>,
    y?: number,
    shift = 0,
    listTop?: number
  ) {
    if (!windowed || !metrics()) {
      return;
    }
    const keep = new Set<Card>();
    // The focused card takes its new place rather than fade out where it
    // stood (inert, which would drop the focus).
    const focused = document.activeElement?.closest<HTMLElement>('.xp-card');
    if (focused && cardOf.has(focused)) {
      keep.add(cardOf.get(focused)!);
    }
    const anchor =
      card === null ? order.find((other) => !other.li.hidden) : card;
    if (anchor && !anchor.li.hidden) {
      const [first, last] = rowsAround(anchor, y);
      keep.add(anchor);
      partition(first, last, keep, linger);
    } else {
      const [top, bottom] = viewRows(shift, listTop);
      partition(top - margin(), bottom + margin(), keep, linger);
    }
  }

  /**
   * A card fading out where it stood keeps its old place in the DOM until
   * it parks, which is the reading order where reading-flow isn't: until
   * then it is inert, out of the tab order and the accessibility tree.
   */
  function fade(card: Card, on: boolean) {
    card.li.toggleAttribute('data-away', on);
    card.li.inert = on;
  }

  /** Cards that faded out where they stood go to their parked block. */
  let settling = 0;
  function settleAway(after: number) {
    clearTimeout(settling);
    settling = window.setTimeout(() => {
      for (const card of cards) {
        // (Out of sight, its flight is over too. Kept in the window as one in
        // flight, it would stretch the window to its new place, however far,
        // and lay out again every card between, whose entrance starts over.)
        if (card.li.dataset.away !== undefined) {
          land(card);
        }
        fade(card, false);
      }
      follow(true);
    }, after);
  }

  /* ---------- Motion ---------- */

  const flying = new Map<HTMLElement, number>();
  // Frames and timers still to come when the page swaps out.
  const frames = new Set<number>();
  const timers = new Set<number>();
  function nextFrame(fn: () => void) {
    const id = requestAnimationFrame(() => {
      frames.delete(id);
      fn();
    });
    frames.add(id);
  }
  function later(fn: () => void, ms: number) {
    const id = window.setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
  }
  const refitting = new WeakMap<HTMLElement, Animation>();
  /**
   * Copies of text blocks as they were (in `view`, at their old boxes),
   * fading out where they stood: inert, unseen by assistive technology,
   * gone once faded. Styled by a list in the old view, so they look as the
   * text did before it re-wrapped.
   */
  function fadeOutText(
    texts: Array<[HTMLElement, number, FlipRect]>,
    view: string,
    s: number,
    frame: DOMRect
  ) {
    if (!texts.length || reducedMotion()) {
      return;
    }
    const layer = document.createElement('div');
    layer.className = 'xp-fading-text pointer-events-none absolute inset-0';
    layer.dataset.view = view;
    layer.inert = true;
    layer.setAttribute('aria-hidden', 'true');
    for (const [el, , first] of texts) {
      // Turned round while it was still fading in, it goes from there: text
      // that had not shown yet leaves no copy. (Timing alone: no style read.)
      const shown =
        refitting.get(el)?.effect?.getComputedTiming().progress ?? 1;
      if (!shown) {
        continue;
      }
      const li = document.createElement('div');
      li.className = 'xp-fading-card contents';
      li.toggleAttribute(
        'data-current',
        el.closest<HTMLElement>('.xp-card')?.dataset.current !== undefined
      );
      const copy = el.cloneNode(true) as HTMLElement;
      for (const node of [copy, ...copy.querySelectorAll<HTMLElement>('*')]) {
        node.removeAttribute('id');
        node.removeAttribute('style');
        node.removeAttribute('data-props-for');
        node.classList.remove('PropFLIP');
      }
      copy.style.cssText = `position: absolute; left: ${first.left - frame.left}px; top: ${first.top - frame.top}px; width: ${first.width}px; height: ${first.height}px; margin: 0; transform: none; opacity: ${shown};`;
      li.append(copy);
      layer.append(li);
    }
    stage.append(layer);
    layer.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 200 * s,
      easing: 'ease-out',
      fill: 'forwards'
    }).onfinish = () => layer.remove();
  }

  /** Text that lands somewhere new fades in there (opacity only). */
  function fadeIn(el: HTMLElement, delay: number, s: number) {
    refitting.get(el)?.cancel();
    refitting.set(
      el,
      el.animate([{ opacity: 0 }, { opacity: 1 }], {
        delay,
        duration: 380 * s,
        easing: 'ease-out',
        fill: 'backwards'
      })
    );
  }

  // A card skips styling and painting its contents while it is off screen
  // (content-visibility), and clips them to its box. A card about to fly
  // must render in full from before the flip until it lands, or its parts
  // would never start their transitions, or be cut off on the way.
  // The shell's glide carries only cards in view, which render already:
  // those keep their containment and widen their clip (`reach`, px) to
  // where their parts set out from, which restyles the card's own box and
  // nothing inside it, before the glide and after.
  function fly(card: Card, s: number, reach?: number) {
    if (reach === undefined) {
      card.li.dataset.flying = '';
    } else {
      card.li.style.setProperty('overflow-clip-margin', `${reach}px`);
    }
    clearTimeout(flying.get(card.li));
    flying.set(
      card.li,
      window.setTimeout(
        () => {
          land(card);
          followSoon();
        },
        (900 + MAX_DELAY) * s
      )
    );
  }
  function land(card: Card) {
    clearTimeout(flying.get(card.li));
    delete card.li.dataset.flying;
    card.li.style.removeProperty('overflow-clip-margin');
    flying.delete(card.li);
  }

  // Hears every flip, including the shell's sidebar. Nothing in here may
  // read style or layout before every delay is written: a flush would start
  // the transitions without their place in the cascade.
  const stopHearing = onFlip((moves) => {
    const s = scale;
    const ranks = new Map<HTMLElement, number>();
    const refits: Array<[HTMLElement, number, FlipRect]> = [];
    // How far outside its box each card the shell glides must paint: as far
    // as any of its parts sets out from where it lands.
    const reaches = new Map<Card, number>();
    for (const move of moves) {
      const li = move.el.closest<HTMLElement>('.xp-card');
      if (!li) {
        continue;
      }
      if (!ranks.has(li)) {
        ranks.set(li, ranks.size);
      }
      if (!mine && GLIDE_CLIP && cardOf.has(li)) {
        const { first, last } = move;
        reaches.set(
          cardOf.get(li)!,
          Math.max(
            reaches.get(cardOf.get(li)!) ?? 0,
            Math.abs(first.left - last.left),
            Math.abs(first.top - last.top),
            Math.abs(first.left + first.width - last.left - last.width),
            Math.abs(first.top + first.height - last.top - last.height)
          )
        );
      }
      // A cascade for the explorer's own changes, card by card in reading
      // order; anything already in flight keeps going without a pause.
      const delay =
        !mine || move.moving
          ? 0
          : Math.min(ranks.get(li)! * STEP, MAX_DELAY);
      if (mine) {
        move.el.style.setProperty('--flip-delay', `${delay}ms`);
      }
      if (
        move.el.classList.contains('xp-text') &&
        Math.abs(move.first.width - move.last.width) > 2
      ) {
        refits.push([move.el, delay, move.first]);
      }
    }
    reaches.forEach((reach, card) => fly(card, s, Math.ceil(reach)));
    // Re-wrapped text can't be stretched into place: a copy of it as it was
    // fades out where it stood, and the text fades in where it lands once
    // the artwork has carried the card there (a list row's description
    // with it).
    fadeOutText(
      refits,
      mine ? fromView : (list.dataset.view ?? 'grid'),
      s,
      stageAt!
    );
    for (const [el, delay] of refits) {
      const detail = cardOf.get(el.closest<HTMLElement>('.xp-card')!)?.detail;
      for (const part of detail ? [el, detail] : [el]) {
        fadeIn(part, (delay + (mine ? ARRIVED_MS : CARRIED_MS)) * s, s);
      }
    }
  });

  // A shell layout change (the sidebar folding) carries only the cards that
  // are actually in view (read in one pass, then marked). Measured on home:
  // the glide costs the same with no card motion at all; one box per card (a
  // translate and a uniform scale) held 60fps but never 120 and scaled the
  // type, so the parts travel on their own. They are marked once the glide
  // has measured them (above), unless the browser can't widen a clip.
  // Before the glide measures where they land (settle), the archive sizes
  // itself from the column's new width (what the ResizeObserver would do a
  // frame late), re-deals its blocks if the column count changed, and holds
  // the reader's place: the first card in view stays where it was on screen,
  // as the browser's scroll anchoring would if the window hadn't turned it
  // off. Its boxes are measured in the viewport, so that scroll is part of
  // the flight.
  let carried: Array<Card> = [];
  let held: { card: Card; y: number } | null = null;
  const unregister = registerFlipTargets(
    () => {
      scale = slomo();
      const top = fold();
      held = null;
      carried = [...near].filter((card) => {
        const box = card.li.getBoundingClientRect();
        const seen = box.bottom > 0 && box.top < innerHeight;
        if (
          seen &&
          box.top >= top - 1 &&
          (!held ||
            box.top < held.y - 1 ||
            (box.top < held.y + 1 &&
              order.indexOf(card) < order.indexOf(held.card)))
        ) {
          held = { card, y: box.top };
        }
        return seen;
      });
      if (!GLIDE_CLIP) {
        const s = slomo();
        carried.forEach((card) => fly(card, s));
      }
      return carried.flatMap(parts);
    },
    {
      viewport: true,
      settle: () => {
        const columns = span;
        size();
        const place = held;
        held = null;
        if (place && !place.card.li.hidden) {
          if (windowed && metrics() && span !== columns) {
            const [first, last] = rowsAround(place.card, place.y);
            partition(first, last, new Set([...carried, place.card]));
          }
          const shift = place.card.li.getBoundingClientRect().top - place.y;
          if (Math.abs(shift) > 0.5) {
            window.scrollBy({ top: shift, behavior: 'instant' });
          }
        }
        // (For the flip's listener, which reads nothing of its own.)
        stageAt = stage.getBoundingClientRect();
      }
    }
  );

  const wide = matchMedia('(min-width: 1024px)');

  /** Where the results start on screen: under the stuck toolbar. */
  function ceiling() {
    return parseFloat(getComputedStyle(bar).top) + bar.offsetHeight - cut;
  }

  /** Where the dock and the phone's tab bar start covering the page. */
  function floor() {
    const style = getComputedStyle(root);
    return (
      innerHeight -
      (parseFloat(style.getPropertyValue('--dock-h')) || 0) -
      (wide.matches ? 0 : parseFloat(style.getPropertyValue('--tabbar-h')) || 0)
    );
  }

  /** The results start too far down the window to be seen for what they are. */
  const beneath = () => stage.getBoundingClientRect().top > innerHeight / 2;

  /** Bring the toolbar to where it sticks, the results under it. The next key
   * typed finds a smooth scroll on its way, and goes straight there: WebKit
   * would add another to it, and end past the results. */
  let revealed = -Infinity;
  function reveal(smooth: boolean) {
    const now = performance.now();
    const going = now - revealed < 1000;
    revealed = now;
    window.scrollTo({
      top: scrollY + stage.getBoundingClientRect().top - ceiling() - 8,
      behavior: smooth && !going ? 'smooth' : 'instant'
    });
  }

  /** Back from an episode by another way, its card is in view, under the
   * toolbar. The page never scrolls back above the archive's top. */
  function placeHome(card: Card) {
    const top = ceiling();
    const bottom = floor();
    const box = card.li.getBoundingClientRect();
    if (box.top < top + 8 || box.bottom > bottom - 8) {
      const least = stage.getBoundingClientRect().top - top;
      const shift = Math.max(
        box.top + box.height / 2 - (top + bottom) / 2,
        Math.min(least, 0)
      );
      if (Math.abs(shift) > 0.5) {
        window.scrollBy({ top: shift, behavior: 'instant' });
      }
    }
  }

  /**
   * Show another cut, order or view, and carry the cards on screen through
   * it. The first card on screen that stays holds its place in the viewport,
   * once the visitor is down in the results; a re-sort holds none. When there
   * is nothing to hold and the visitor is down in the results, they start
   * under the toolbar again. `scroll`, where the page was on the step through
   * history being returned to, replaces all of that. `results` brings the
   * results up into view when they are further down the page.
   */
  function change(
    next: ExplorerState,
    {
      scroll,
      results,
      now
    }: {
      scroll?: number;
      results?: boolean;
      /** Called from a frame, before it paints. */
      now?: boolean;
    }
  ) {
    // On screen now: in the viewport (read in one pass over the cards the
    // observer has near it), or still in flight from the last change (its
    // box may be far away while its parts are not). Cards that come into
    // view from further away rise in instead of flying.
    const before = new Set<Card>();
    for (const card of near) {
      const box = card.li.getBoundingClientRect();
      if (box.bottom > 0 && box.top < innerHeight) {
        before.add(card);
      }
    }
    for (const li of flying.keys()) {
      before.add(cardOf.get(li)!);
    }
    scale = slomo();
    // Every read before the change comes first, in one pass; the first write
    // (marking the cards as flying) waits until the flip has measured them.
    const top = fold();
    // Where the reader is, unless the change places them itself. With the top
    // of the results in view they are there, not at a card further down.
    const listTop = list.getBoundingClientRect().top;
    const within = listTop < top - 1;
    const seen = (
      scroll === undefined && next.sort === state.sort && within
        ? [...before]
        : []
    )
      .filter((card) => !card.li.hidden)
      .map((card) => ({ card, y: card.li.getBoundingClientRect().top }))
      .filter(({ y }) => y >= top - 1 && y < innerHeight)
      .sort((a, b) => a.y - b.y);
    const rising = Boolean(
      results && (beneath() || (!within && performance.now() - revealed < 1000))
    );
    const shownBefore = new Set(cards.filter((card) => !card.li.hidden));

    // Cards on screen that are about to leave fade out where they stand.
    const frame = stage.getBoundingClientRect();
    const leaving = [...before].filter((card) => !card.li.hidden);
    const boxes = leaving.map((card) => card.li.getBoundingClientRect());

    const targets = [...before].flatMap(parts);

    fromView = list.dataset.view ?? 'grid';
    mine = true;
    let position: Map<Element, number> | undefined;
    const rank = (el: HTMLElement) =>
      (position ??= new Map(order.map((card, n) => [card.li, n]))).get(
        el.closest('.xp-card')!
      )!;
    flip(
      targets,
      () => {
        // The browser's own scroll anchoring would pick its own card and
        // adjust again a frame later; this change places the reader itself.
        list.dataset.moving = '';
        before.forEach((card) => fly(card, scale));
        render(next);
        // Cards on screen that left the cut fade out where they stood:
        // marked and pinned there the moment they leave, before anything
        // reads style, which would take them out at once (display: none,
        // no fade). A card whose new place is out of the window is pinned
        // once the window has moved (below).
        const pin = (card: Card, i: number, at = frame) => {
          const box = boxes[i]!;
          card.li.style.setProperty('--xp-x', `${box.left - at.left}px`);
          card.li.style.setProperty('--xp-y', `${box.top - at.top}px`);
          card.li.style.setProperty('--xp-w', `${box.width}px`);
          card.li.style.setProperty('--xp-h', `${box.height}px`);
        };
        leaving.forEach((card, i) => {
          card.li.toggleAttribute('data-exit', card.li.hidden);
          if (card.li.hidden) {
            pin(card, i);
          }
        });
        // The window moves with the reader: around the card that holds
        // their place, or the top of the results (just under the toolbar).
        const held = seen.find(({ card }) => !card.li.hidden);
        const atTop = scroll === undefined && !held && within;
        if (windowed) {
          reWindow(
            held?.card ?? (atTop || rising ? null : undefined),
            new Set(leaving),
            held ? held.y : atTop || rising ? ceiling() + 8 : undefined,
            scroll === undefined ? 0 : scrollY - scroll,
            listTop
          );
        }
        leaving.forEach((card, i) => {
          if (!card.li.hidden && card.li.dataset.away !== undefined) {
            pin(card, i);
          }
        });
        if (scroll !== undefined) {
          window.scrollTo({ top: scroll, behavior: 'instant' });
        } else if (held) {
          // Hold the reader's place.
          window.scrollBy({
            top: held.card.li.getBoundingClientRect().top - held.y,
            behavior: 'instant'
          });
        } else if (rising) {
          reveal(!reducedMotion());
        } else if (atTop) {
          window.scrollBy({
            top: list.getBoundingClientRect().top - top - 8,
            behavior: 'instant'
          });
        }
        // Where the stage is now, for the copies of re-wrapped text (read
        // here, where the flip is about to lay the page out anyway).
        stageAt = stage.getBoundingClientRect();
        // Where the page has scrolled, the cards fading out stay where they
        // stood on screen, not on the stage.
        if (Math.abs(stageAt.top - frame.top) > 0.5) {
          leaving.forEach((card, i) => {
            if (card.li.hidden || card.li.dataset.away !== undefined) {
              pin(card, i, stageAt!);
            }
          });
        }
      },
      // The cascade runs in the order the cards are shown.
      { order: (a, b) => rank(a) - rank(b) }
    );
    mine = false;
    if (windowed) {
      settleAway(320 * scale);
    }
    // Let the browser's anchoring forget the old layout before it resumes.
    nextFrame(() => nextFrame(() => delete list.dataset.moving));

    if (reducedMotion()) {
      return;
    }
    // Cards that were shown but far away and now slide into view rise in.
    // Found at the start of the next frame (still before it paints), where
    // the layout this read needs is computed once, with the frame's own,
    // rather than forced a second time inside the handler (a change made in
    // a frame finds them at once). Where cards on screen are leaving, they rise
    // once those have cleared their text (explorer.css), so the two never read
    // over each other.
    const s = scale;
    const clearing = leaving.some(
      (card) =>
        card.li.dataset.exit !== undefined || card.li.dataset.away !== undefined
    )
      ? LEAVE_MS
      : 0;
    const rise = () =>
      onScreen()
        .filter((card) => !before.has(card) && shownBefore.has(card))
        .forEach((card, i) => {
          // (Arriving, its picture fades in once loaded: explorer.css.)
          card.li.dataset.join = '';
          later(() => delete card.li.dataset.join, 700 * s);
          card.li.animate(
            [
              { opacity: 0, translate: '0 32px' },
              { opacity: 1, translate: '0 0' }
            ],
            {
              delay: (clearing + Math.min(i * STEP, MAX_DELAY)) * s,
              duration: 520 * s,
              easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
              fill: 'backwards'
            }
          );
        });
    if (now) {
      rise();
    } else {
      nextFrame(rise);
    }
  }

  /* ---------- State ---------- */

  function render(next: ExplorerState) {
    const shown = cards.filter((card) => matches(card.entry, next));
    const visible = new Set(shown);
    // Cards that join the cut fade up into their cell (@starting-style keys
    // on the mark); a card only moving between the grid and a parked block
    // is not arriving.
    const joined: Array<HTMLElement> = [];
    for (const card of cards) {
      const was = card.li.hidden;
      const hide = !visible.has(card);
      if (hide !== was) {
        card.li.hidden = hide;
      }
      if (!hide) {
        card.li.removeAttribute('data-exit');
        if (was) {
          card.li.dataset.join = '';
          joined.push(card.li);
        }
      }
    }
    if (joined.length) {
      later(
        () => joined.forEach((li) => delete li.dataset.join),
        700 * scale
      );
    }
    if (next.sort !== sorted) {
      sorted = next.sort;
      order = [...cards].sort((a, b) => compare(next.sort)(a.entry, b.entry));
      if (READING_FLOW) {
        order.forEach((card, i) => (card.li.style.order = String(i)));
      } else if (!windowed) {
        // Elsewhere the DOM order is the reading order (windowed, the
        // window keeps its own in step). Moving a card drops the focus in
        // it, so that goes back where it was.
        const focused = document.activeElement;
        list.append(...order.map((card) => card.li));
        if (
          focused instanceof HTMLElement &&
          focused !== document.activeElement &&
          list.contains(focused)
        ) {
          focused.focus({ preventScroll: true });
        }
      }
    }
    list.dataset.view = next.view;

    empty.hidden = shown.length > 0;
    empty.querySelector('[data-xp-empty-what]')!.textContent = next.q
      ? `“${next.q}”`
      : 'those filters';
    shownCount.textContent = String(shown.length);
    ofTotal.hidden = !isFiltered(next);
  }

  /** Make the controls say what the state is (after a URL load or a back). */
  function syncControls(next: ExplorerState) {
    if (search.value.trim() !== next.q) {
      search.value = next.q;
    }
    for (const name of ['view', 'kind', 'sort', 'year', 'guest'] as const) {
      // (Set through the list, '' checks nothing in Chromium and WebKit.)
      for (const input of form.querySelectorAll<HTMLInputElement>(
        `input[name="${name}"]`
      )) {
        input.checked = input.value === next[name];
      }
    }
    progressButton.setAttribute('aria-pressed', String(next.progress));
    for (const name of ['sort', 'year', 'guest'] as const) {
      const label = form.querySelector(`[data-xp-label="${name}"]`);
      const field = form.elements.namedItem(name) as RadioNodeList | null;
      const option = [...(field ?? [])].find(
        (input) => (input as HTMLInputElement).checked
      );
      if (label) {
        label.textContent = next[name]
          ? (option?.parentElement?.querySelector('span:not([class])')
              ?.textContent ?? next[name])
          : name === 'year'
            ? 'Any'
            : 'Anyone';
        if (name !== 'sort') {
          label
            .closest('.xp-pick')!
            .toggleAttribute('data-on', Boolean(next[name]));
          const unset = form.querySelector<HTMLElement>(
            `[data-xp-unset="${name}"]`
          );
          if (unset) {
            unset.hidden = !next[name];
          }
        }
        // The With chip shows the chosen person's face.
        if (name === 'guest') {
          const face = form.querySelector<HTMLElement>('[data-xp-face]');
          const photo =
            option?.parentElement?.querySelector<HTMLImageElement>(
              '.person-face img'
            );
          if (face) {
            face.hidden = !next.guest || !photo;
            if (photo) {
              face.querySelector('img')!.src = photo.currentSrc || photo.src;
            }
          }
        }
      }
    }
    form.querySelector<HTMLElement>('[data-xp-reset]')!.hidden =
      !isFiltered(next);
  }

  let announce = 0;
  function tell(next: ExplorerState) {
    clearTimeout(announce);
    announce = window.setTimeout(() => {
      const count = cards.filter((card) => !card.li.hidden).length;
      status.textContent =
        count === 0
          ? 'No episodes match.'
          : isFiltered(next)
            ? `${count} of ${cards.length} episodes shown.`
            : `All ${cards.length} episodes shown.`;
    }, 500);
  }

  const path = location.pathname;
  // The hash the page last followed or wrote.
  let at = location.hash;
  let lastParam = '';
  let writing = 0;

  /** The hash for a state, or `''` when it is the address already. */
  function address(next: ExplorerState) {
    const hash = toHash(next) || ALL;
    return location.hash === hash || (!location.hash && hash === ALL)
      ? ''
      : hash;
  }

  function go(hash: string, options: Parameters<typeof navigate>[1]) {
    // To the router, a change of hash alone is a move within the page.
    // On its way to the new address the router rewrites the entry it is
    // leaving, which reads as a move back to the old cut: the address is
    // followed again only once the router has settled.
    writing++;
    const settled = () => {
      writing--;
      fromAddress();
    };
    navigate(location.pathname + location.search + hash, options).then(
      settled,
      settled
    );
  }

  /** Consecutive changes to one control (typing, arrowing through a menu)
   * are one step in history; switching controls starts a new one. */
  function remember(next: ExplorerState, param: string) {
    const hash = address(next);
    if (hash) {
      go(hash, { history: param === lastParam ? 'replace' : 'push' });
      lastParam = param;
    }
  }

  /**
   * Where the visitor has got to in each episode (the media engine keeps
   * saving it as they listen): progress bars, and the In progress chip.
   */
  function readProgress(next = state) {
    for (const card of cards) {
      showProgress(card, readPosition(card.li.dataset.id!));
    }
    countProgress(next);
  }

  function showProgress(card: Card, position: number) {
    card.entry.position = position;
    if (inProgress(card.entry)) {
      card.li.style.setProperty(
        '--xp-progress',
        String(Math.min(position / card.entry.duration, 1))
      );
    } else {
      card.li.style.removeProperty('--xp-progress');
    }
  }

  function countProgress(next = state) {
    const started = cards.filter((card) => inProgress(card.entry)).length;
    progressButton.hidden = started === 0 && !next.progress;
    progressButton.querySelector('[data-xp-progress-count]')!.textContent =
      String(started);
  }

  // Typing is one change a frame, however many keys land before it.
  let typing = 0;
  function commit(
    next: ExplorerState,
    param: string | null,
    { now, scroll }: { now?: boolean; scroll?: number } = {}
  ) {
    if (typing) {
      // A control changed before the typing's frame keeps what was typed;
      // a reset or an address replaces it.
      cancelAnimationFrame(typing);
      typing = 0;
      if (param && param !== 'reset') {
        next = { ...next, q: search.value.trim() };
      }
    }
    if (toHash(next) === toHash(state)) {
      return;
    }
    if (param === 'q') {
      // Only the loaded episode's place moves while it plays; every other
      // card's is current (a pause updates it).
      if (live) {
        showProgress(live, readPosition(live.li.dataset.id!));
      }
      countProgress(next);
    } else {
      readProgress(next);
    }
    change(next, {
      scroll,
      // Typed, or by a link from elsewhere on the page.
      results:
        isFiltered(next) &&
        (param === 'q' || (param === null && scroll === undefined)),
      now
    });
    state = next;
    syncControls(next);
    tell(next);
    if (param) {
      remember(next, param);
    }
  }

  // The media clock (`--live-progress`, `--live-paused`) is written only
  // where an element opts in. Only the playing episode's progress lights and
  // the hero's on-air levels opt in, and only while it is the current one, so
  // a tick restyles a handful of elements and never the archive.
  const byId = new Map(cards.map((card) => [card.li.dataset.id, card]));
  const hero = document.querySelector<HTMLElement>('.xp-hero');
  let clocked: Array<HTMLElement> = [];
  const stopClock = effect(() => {
    const id = currentEpisode.value?.id;
    clocked.forEach((el) => delete el.dataset.propsFor);
    clocked = [];
    if (!id) {
      return;
    }
    const card = byId.get(id);
    if (card) {
      clocked.push(...card.li.querySelectorAll<HTMLElement>('.xp-progress'));
    }
    if (hero?.dataset.id === id) {
      clocked.push(
        ...hero.querySelectorAll<HTMLElement>('.xp-hero-progress, .xp-onair')
      );
    }
    clocked.forEach((el) => (el.dataset.propsFor = 'media-clock'));
  });

  let live: Card | null = null;
  const stopCards = startCards(list, (li) => {
    live = li && cardOf.get(li)!;
  });

  // A pause saves the place (the engine: where it stopped, or 0 at the
  // end), and the loaded card's progress follows: its bar, the In progress
  // count, and the cut when that filter is on. Never on a tick (savedPlace).
  const before = savedPlace.peek();
  const stopProgress = effect(() => {
    const place = savedPlace.value;
    if (!place || place === before) {
      return;
    }
    untracked(() => {
      const card = byId.get(place.id);
      if (!card) {
        return;
      }
      const was = inProgress(card.entry);
      showProgress(card, place.seconds);
      if (inProgress(card.entry) !== was) {
        countProgress();
        if (state.progress) {
          render(state);
        }
      }
    });
  });

  // Every card's exact size follows from the stage's width (explorer.css).
  // (The heading is as wide as the stage, and its size never depends on
  // the cards'.)
  const heading = root.querySelector<HTMLElement>('.xp-heading')!;
  function size() {
    // Every read before any write, and only what changed is written (coming
    // home, the archive arrived sized already). Stuck on a phone on its side,
    // the toolbar shows only its first row (explorer.css): what sits under
    // it sits under that.
    cut =
      parseFloat(getComputedStyle(bar).getPropertyValue('--xp-bar-cut')) || 0;
    const barHeight = `${bar.offsetHeight - cut}px`;
    const was = width;
    width = `${heading.clientWidth}px`;
    rootWidth = root.getBoundingClientRect().width;
    const set = (el: HTMLElement, name: string, value: string) => {
      if (el.style.getPropertyValue(name) !== value) {
        el.style.setProperty(name, value);
      }
    };
    set(root, '--xp-bar-h', barHeight);
    // The stage's width doesn't inherit (explorer.css): it goes where
    // something sizes from it, so a width change restyles those alone.
    for (const el of [stage, list]) {
      set(el, '--xp-w', width);
    }
    if (stage.dataset.sized === undefined) {
      stage.dataset.sized = '';
    }
    lastSize = { key: sizeKey(), width, bar: barHeight };
    return width !== was;
  }
  const sizes = new ResizeObserver(() => {
    const place = seenRow;
    const columns = span;
    const resized = size();
    foreseeSoon();
    if (!windowed) {
      startWindow();
      return;
    }
    // A new column count re-deals the parked blocks' rows at once. Rows
    // that only grow or shrink keep every card in its place, so while the
    // sidebar's edge is dragged the window just follows, as on a scroll.
    const recount = metrics() && span !== columns;
    // A width the archive wasn't sized for already (a window resize, the
    // rail snapping where it doesn't glide; the glide sizes it in its
    // settle) holds the reader's place: the first card in view goes back
    // to where it was on screen, as the browser's scroll anchoring would.
    const card =
      resized && place?.span === columns
        ? order.filter((other) => !other.li.hidden)[place.row * columns]
        : undefined;
    if (!card || !place) {
      if (recount) {
        follow(true);
      } else {
        followSoon();
      }
      return;
    }
    if (recount) {
      const [first, last] = rowsAround(card, place.y);
      partition(first, last, kept().add(card));
    } else {
      followSoon();
    }
    // Row tops on both sides (a card's box stands out of its row).
    const row = Math.floor((place.row * columns) / span);
    const shift =
      list.getBoundingClientRect().top + row * pitch - place.y;
    if (Math.abs(shift) > 0.5) {
      window.scrollBy({ top: shift, behavior: 'instant' });
    }
  });
  sizes.observe(bar);
  sizes.observe(heading);

  /* ---------- Controls ---------- */

  form.addEventListener(
    'input',
    (event) => {
      if (event.target === search && !typing) {
        typing = requestAnimationFrame(() => {
          typing = 0;
          commit({ ...state, q: search.value.trim() }, 'q', { now: true });
        });
      }
    },
    { signal }
  );

  form.addEventListener(
    'change',
    (event) => {
      const input = event.target as HTMLInputElement;
      if (input.type !== 'radio') {
        return;
      }
      commit({ ...state, [input.name]: input.value }, input.name);
    },
    { signal }
  );

  // Picking an option with a click or Space settles the menu; a set
  // filter's × clears it. (An arrow key clicks the radio it moves to, from
  // its keydown: the menu stays open to be walked. Space and Enter settle
  // on the choice it came to rest on; not every browser clicks that one.)
  let arrowing = false;
  form.addEventListener(
    'keydown',
    (event) => {
      arrowing = event.key.startsWith('Arrow');
      const target = event.target as Element;
      if (
        (event.key === ' ' || event.key === 'Enter') &&
        target.matches('.xp-menu input:checked')
      ) {
        event.preventDefault();
        target.closest<HTMLElement>('[popover]')!.hidePopover();
      }
    },
    { signal }
  );
  form.addEventListener('keyup', () => (arrowing = false), { signal });
  form.addEventListener(
    'click',
    (event) => {
      const target = event.target as Element;
      const input = target.closest('.xp-menu input');
      if (input && !arrowing) {
        input.closest<HTMLElement>('[popover]')?.hidePopover();
      }
      const unset = target.closest<HTMLElement>('[data-xp-unset]');
      if (unset) {
        const name = unset.dataset.xpUnset as 'year' | 'guest';
        commit({ ...state, [name]: '' }, name);
        unset
          .closest('.xp-filter')
          ?.querySelector<HTMLElement>('.xp-pick')
          ?.focus();
      }
    },
    { signal }
  );

  form.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      form.querySelector<HTMLElement>('.xp-menu:popover-open')?.hidePopover();
      search.blur();
    },
    { signal }
  );

  // (The button goes with the filters: from the keyboard, the focus moves to
  // the field. A press leaves it to the page, whose keys play.)
  for (const button of root.querySelectorAll<HTMLElement>(
    'button[type="reset"], [data-xp-clear]'
  )) {
    button.addEventListener(
      'click',
      (event) => {
        event.preventDefault();
        commit(
          { ...DEFAULT_STATE, sort: state.sort, view: state.view },
          'reset'
        );
        if (event.detail === 0) {
          search.focus({ preventScroll: true });
        }
      },
      { signal }
    );
  }

  // Opening a menu puts you on its current choice, and points its caret at
  // its chip, however far the menu was moved to fit (explorer.css).
  for (const menu of form.querySelectorAll<HTMLElement>('.xp-menu')) {
    const chip = form.querySelector<HTMLElement>(
      `[popovertarget="${menu.id}"]`
    );
    menu.addEventListener(
      'toggle',
      (event) => {
        if ((event as ToggleEvent).newState !== 'open') {
          return;
        }
        menu.querySelector<HTMLInputElement>('input:checked')?.focus();
        if (chip) {
          const at = chip.getBoundingClientRect();
          const box = menu.getBoundingClientRect();
          const x = at.left + at.width / 2 - box.left;
          menu.style.setProperty(
            '--xp-caret',
            `${Math.min(Math.max(x, 24), box.width - 24)}px`
          );
        }
      },
      { signal }
    );
  }

  progressButton.addEventListener(
    'click',
    () => commit({ ...state, progress: !state.progress }, 'progress'),
    { signal }
  );

  root.querySelector('[data-xp-top]')!.addEventListener(
    'click',
    (event) => {
      window.scrollTo({
        top: 0,
        behavior: reducedMotion() ? 'auto' : 'smooth'
      });
      // From the keyboard, carry on from the search field.
      if ((event as MouseEvent).detail === 0) {
        search.focus({ preventScroll: true });
      }
    },
    { signal }
  );

  // While the page scrolls the window follows.
  addEventListener('scroll', followSoon, { passive: true, signal });
  // A card's controls carry a scroll margin that clears the sticky toolbar
  // and the dock (explorer.css). Chromium honors it when focus scrolls a
  // control into view; Firefox doesn't scroll a control that is only partly
  // hidden, so it can sit under the toolbar. Bringing it in here honors the
  // margin everywhere, and where the browser already did nothing moves.
  // Only keyboard focus: a press focuses its button too, and scrolling then
  // would move the button out from under the pointer before the click.
  list.addEventListener(
    'focusin',
    (event) => {
      const target = event.target as HTMLElement;
      if (target.matches('.xp-card :is(a, button):focus-visible')) {
        target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    },
    { signal }
  );

  // Find in page opens a parked block where the match is and scrolls to it;
  // the window then moves there (and closes the block again).
  for (const block of [above, below]) {
    block.addEventListener(
      'beforematch',
      () => requestAnimationFrame(() => follow(true)),
      { signal }
    );
  }

  // The address moved within the page: Back and Forward (which the router
  // keeps on the page, as a change of hash), or a link to another cut, like
  // a face in the hero. The router announces neither; the browser does, with
  // the Navigation API, and with hashchange for a step through history.
  function fromAddress(event?: Event) {
    if (
      writing ||
      location.pathname !== path ||
      location.hash === at
    ) {
      return;
    }
    const episode = oldAddress(root);
    if (episode) {
      // Noted first: the router's own notes on this entry come back here.
      at = location.hash;
      leaveFor(episode);
      return;
    }
    // (A skip link's hash leaves everything as it is.)
    if (!isStateHash(location.hash)) {
      return;
    }
    // On a step through history the router puts the page back where it was,
    // but only after this: the change goes there itself.
    const { navigationType, state: entry } = (event ?? {}) as {
      navigationType?: string;
      state?: unknown;
    };
    const scroll: number | undefined =
      navigationType === 'traverse' || entry
        ? history.state?.scrollY
        : undefined;
    const here = (at = location.hash);
    const next = known(parseState(at));
    if (toHash(next) === toHash(state)) {
      return;
    }
    lastParam = '';
    commit(next, null, { scroll });
    if (scroll !== undefined) {
      // Chromium plays one more step of a glide this cut short.
      const again = () => {
        if (at === here) {
          window.scrollTo({ top: scroll, behavior: 'instant' });
        }
      };
      nextFrame(() => {
        again();
        nextFrame(again);
      });
    }
  }
  // (The router hears popstate too, and scrolls: this goes first.)
  addEventListener('popstate', fromAddress, { capture: true, signal });
  addEventListener('hashchange', () => fromAddress(), { signal });
  // The Navigation API's, where the browser has one (TypeScript's DOM
  // types don't describe it yet).
  (window as { navigation?: EventTarget }).navigation?.addEventListener(
    'currententrychange',
    fromAddress,
    { signal }
  );

  // Arriving with a cut: show it at once, without motion.
  readProgress();
  syncControls(state);
  if (toHash(state)) {
    render(state);
  }
  delete document.documentElement.dataset.xpPending;

  // Back from an episode (EpisodeList starts the explorer as the page is
  // swapped in, before the morph home is captured): the router restored the
  // scroll the page had when it left, in the archive as it arrives; in this
  // cut and view it may reach further. Home by another way, the card for the
  // episode just left (named for the morph) is brought into view, under the
  // toolbar, at its exact place.
  // With a filter, it is the results that are.
  const back = list.querySelector<HTMLElement>('.xp-card[data-vt-named]');
  if (!returning && isFiltered(state)) {
    size();
    if (beneath()) {
      reveal(false);
    }
  } else if (back && !back.hidden && cardOf.has(back)) {
    size();
    if (returning && restored) {
      window.scrollTo({ top: restored, behavior: 'instant' });
    }
    const box = back.getBoundingClientRect();
    if (box.bottom <= fold() || box.top >= floor()) {
      placeHome(cardOf.get(back)!);
    }
  }

  document.addEventListener(
    'astro:before-swap',
    () => {
      lifetime.abort();
      watcher.disconnect();
      sizes.disconnect();
      stopHearing();
      stopClock();
      stopCards();
      stopProgress();
      clocked.forEach((el) => delete el.dataset.propsFor);
      unregister();
      flying.forEach((timer) => clearTimeout(timer));
      timers.forEach((timer) => clearTimeout(timer));
      frames.forEach((frame) => cancelAnimationFrame(frame));
      cancelAnimationFrame(typing);
      clearTimeout(announce);
      clearTimeout(settling);
      cancelAnimationFrame(following);
      clearTimeout(foreseeing);
      starting?.();
    },
    { once: true, signal }
  );
}
