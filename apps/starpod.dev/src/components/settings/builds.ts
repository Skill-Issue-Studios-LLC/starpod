// The publish bar's machine: one build at a time, preview or production,
// polled until the host says ready or failed. A plan that cannot go live
// turns Publish into Standard's checkout.
import { useEffect, useState } from 'preact/hooks';

import { sameSettings } from '../../lib/same-settings';
import type { Deployment, ShowSettings, Target } from '../../server/model';

export type Build =
  | { state: 'idle' }
  | { state: 'starting'; target: Target }
  | Deployment
  | { state: 'checkout' }
  /** Another tab saved over the draft this one sent: only reloading shows the saved one. */
  | { state: 'conflict'; message: string };

const POLL_MS = 1500;

async function errorOf(response: Response | null) {
  if (!response) return 'We could not reach Starpod. Check your connection and try again.';
  const body = (await response.json().catch(() => ({}))) as { error?: string };
  return body.error ?? 'Something went wrong on our side. Try again.';
}

export function useBuilds(
  showId: string,
  /** The signed-in owner, whose Publish a checkout return carries out. */
  ownerId: string,
  initial: Deployment | null,
  /** `initial` is a build of the published settings, so trying it again is an update, not a Publish. */
  initiallyUpdating: boolean,
  events: {
    /**
     * Before a build starts: the draft must be saved. Answers with the draft
     * it saved, which is what gets built, or null when it could not.
     */
    beforeStart: () => Promise<ShowSettings | null>;
    /** The draft on screen now: what a click on Publish means. */
    current: () => ShowSettings;
    /** The build started, from `saved`. */
    started: (deployment: Deployment, saved: ShowSettings) => void;
    /** `published`: for production, what the server now has published. */
    ready: (deployment: Extract<Deployment, { state: 'ready' }>, published?: ShowSettings | null) => void;
  }
) {
  const [build, setBuild] = useState<Build>(initial ?? { state: 'idle' });
  // Whether the build is of the published settings, for the feed's changes, rather than of the draft.
  const [updating, setUpdating] = useState(initiallyUpdating);

  const watching = build.state === 'building' ? build : null;
  const id = watching?.id ?? null;
  useEffect(() => {
    if (!watching) return;
    const { id, target } = watching;
    let stopped = false;
    const poll = async () => {
      const response = await fetch(`/api/shows/${showId}/deployments/${id}`).catch(() => null);
      if (stopped) return;
      // Signed out, or the build is not ours to see: asking again won't help.
      // The build itself carries on either way.
      if (response && response.status >= 400 && response.status < 500) {
        const message =
          response.status === 401
            ? 'You were signed out. Sign in again to follow your build; it keeps going meanwhile.'
            : await errorOf(response);
        setBuild({ state: 'error', id, target, message });
        return;
      }
      // A body cut off mid-read counts as no answer: ask again.
      const body = response?.ok
        ? ((await response.json().catch(() => null)) as (Deployment & { published?: ShowSettings | null }) | null)
        : null;
      if (stopped) return;
      if (body) {
        const { published, ...next } = body;
        if (next.state !== 'building') {
          setBuild(next);
          if (next.state === 'ready') events.ready(next, published);
          return;
        }
      }
      timer = setTimeout(poll, POLL_MS);
    };
    let timer = setTimeout(poll, POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id]);

  /**
   * Starts a build of the saved draft. With `only`, starts it only if the
   * saved draft is exactly that, and answers whether it started.
   */
  async function start(target: Target, only?: ShowSettings): Promise<boolean> {
    // Refused below, the bar goes back to what it was following, such as
    // a preview another tab started.
    const previous = { build, updating };
    setUpdating(false);
    setBuild({ state: 'starting', target });
    const clicked = events.current();
    const saved = await events.beforeStart();
    if (saved && only && !sameSettings(saved, only)) {
      setBuild(previous.build);
      setUpdating(previous.updating);
      return false;
    }
    if (!saved) {
      setBuild({
        state: 'error',
        id: '',
        target,
        message: 'Your latest changes are not saved yet. We keep trying; try again in a moment.'
      });
      return false;
    }
    // The server builds exactly what was saved, so what `started` records is what is built.
    const response = await fetch(`/api/shows/${showId}/${target === 'production' ? 'publish' : 'preview'}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(saved)
    }).catch(() => null);
    if (!response?.ok) {
      const failed = response?.clone();
      const conflict = response?.status === 409 && (await failed?.json().catch(() => null))?.conflict === 'draft';
      const message = await errorOf(response);
      setBuild(conflict ? { state: 'conflict', message } : { state: 'error', id: '', target, message });
      return false;
    }
    const body = (await response.json().catch(() => null)) as Deployment | { checkout: string } | null;
    if (!body) {
      setBuild({ state: 'error', id: '', target, message: await errorOf(null) });
      return false;
    }
    if ('checkout' in body) {
      // What was on screen at the click, not a later edit the save picked up.
      rememberCheckoutIntent(showId, ownerId, clicked);
      setBuild({ state: 'checkout' });
      location.assign(body.checkout);
      return false;
    }
    setBuild(body);
    events.started(body, saved);
    return true;
  }

  /** Rebuilds what is published from the feed as it is now. The draft stays as it is, published or not. */
  async function update(): Promise<void> {
    setUpdating(true);
    setBuild({ state: 'starting', target: 'production' });
    const response = await fetch(`/api/shows/${showId}/update`, { method: 'POST' }).catch(() => null);
    const body = response?.ok ? ((await response.clone().json().catch(() => null)) as Deployment | null) : null;
    setBuild(body ?? { state: 'error', id: '', target: 'production', message: await errorOf(response?.ok ? null : response) });
  }

  return { build, updating, start, update, dismiss: () => setBuild({ state: 'idle' }) };
}

// What Publish was pressed on before checkout, and by whom, kept for the
// return: only that draft is published on the way back, and only for the
// owner who pressed it. Another account in the same tab (one that claimed
// the show meanwhile) gets no Publish it didn't press.
const intentKey = (showId: string) => `starpod:checkout:${showId}`;
type Intent = { ownerId: string; saved: ShowSettings };

export function rememberCheckoutIntent(showId: string, ownerId: string, saved: ShowSettings) {
  try {
    sessionStorage.setItem(intentKey(showId), JSON.stringify({ ownerId, saved } satisfies Intent));
  } catch {
    // Storage off: the return leaves Publish to the owner.
  }
}

/** The draft `ownerId` pressed Publish on before checkout, once. */
export function takeCheckoutIntent(showId: string, ownerId: string): ShowSettings | null {
  try {
    const stored = sessionStorage.getItem(intentKey(showId));
    const intent = stored ? (JSON.parse(stored) as Partial<Intent>) : null;
    if (intent?.ownerId !== ownerId || !intent.saved) return null;
    sessionStorage.removeItem(intentKey(showId));
    return intent.saved;
  } catch {
    return null;
  }
}

