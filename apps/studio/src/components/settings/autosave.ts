// Every edit saves the draft: debounced while typing, in order, retried
// while trying again can help. `flush` waits for the latest draft to be
// stored, for the buttons that build what the server holds, and answers
// with the draft it stored, or why the save failed.
import { useEffect, useRef, useState } from 'preact/hooks';

import type { ShowSettings } from '../../server/model';

/** Why the draft isn't stored. */
export type SaveFailure = 'signed-out' | 'gone' | 'refused' | 'unreached' | 'our-fault';

export type SaveState = { state: 'saved' } | { state: 'saving' } | { state: 'failed'; why: SaveFailure };

export type Flushed = { ok: true; draft: ShowSettings } | { ok: false; why: SaveFailure };

export const SAVE_FAILURES: Record<SaveFailure, string> = {
  'signed-out': 'You’re signed out, so your changes aren’t saved. Sign in again in another tab, and keep this one open.',
  gone: 'This show isn’t on the account you’re signed in to, so your changes can’t be saved. Check that you signed in with the right email.',
  refused: 'Starpod could not accept your last change, so it isn’t saved. Undo it, or reload the page to go back to what was saved.',
  unreached: 'We could not reach Starpod, so your changes aren’t saved yet. Check your connection. We keep trying.',
  'our-fault': 'Something went wrong on our side, so your changes aren’t saved yet. Keep this page open. We keep trying.'
};

/** What the server's answer, or none, says went wrong. */
function failureOf(response: Response | null): SaveFailure {
  if (!response) return 'unreached';
  const { status } = response;
  if (status === 401) return 'signed-out';
  if (status === 404) return 'gone';
  return status >= 400 && status < 500 && status !== 408 && status !== 429 ? 'refused' : 'our-fault';
}

/** Saving the same draft again gets the same answer: only another edit, Publish or Preview tries again. */
const isFinal = (why: SaveFailure) => why === 'gone' || why === 'refused';

const WAIT_MS = 600;
const RETRY_MS = 3000;

export function useAutosave(showId: string, draft: ShowSettings) {
  const [state, setState] = useState<SaveState>({ state: 'saved' });
  const latest = useRef(draft);
  /**
   * The body the server is known to hold. Unknown (null) after a failed
   * save: the request may have landed without its answer reaching us.
   */
  const stored = useRef<string | null>(JSON.stringify(draft));
  const chain = useRef<Promise<Flushed>>(Promise.resolve({ ok: true, draft }));
  /** The body of the save on its way, if one is. */
  const sending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  latest.current = draft;

  function save(): Promise<Flushed> {
    clearTimeout(timer.current);
    chain.current = chain.current.then(async (): Promise<Flushed> => {
      // The save before this one may have set a retry, which this one is.
      clearTimeout(timer.current);
      const current = latest.current;
      const body = JSON.stringify(current);
      if (body === stored.current) {
        setState({ state: 'saved' });
        return { ok: true, draft: current };
      }
      sending.current = body;
      const response = await fetch(`/api/shows/${showId}/draft`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body
      }).catch(() => null);
      sending.current = null;
      if (response?.ok) {
        stored.current = body;
        setState({ state: JSON.stringify(latest.current) === body ? 'saved' : 'saving' });
        return { ok: true, draft: current };
      }
      stored.current = null;
      const why = failureOf(response);
      setState({ state: 'failed', why });
      if (!isFinal(why)) timer.current = setTimeout(save, RETRY_MS);
      return { ok: false, why };
    });
    return chain.current;
  }

  useEffect(() => {
    clearTimeout(timer.current);
    // Back to what is stored, with nothing on its way: nothing to send.
    if (sending.current === null && JSON.stringify(draft) === stored.current) {
      setState({ state: 'saved' });
      return;
    }
    // What went wrong stays on screen until a save goes through.
    setState((now) => (now.state === 'failed' ? now : { state: 'saving' }));
    timer.current = setTimeout(save, WAIT_MS);
  }, [draft]);

  // Leaving with an edit not yet sent, a revert while a save is on its way
  // included: send it now. Compared with what the server ends up holding.
  useEffect(() => {
    const leave = () => {
      if (JSON.stringify(latest.current) !== (sending.current ?? stored.current)) {
        navigator.sendBeacon?.(
          `/api/shows/${showId}/draft`,
          new Blob([JSON.stringify(latest.current)], { type: 'application/json' })
        );
      }
    };
    addEventListener('pagehide', leave);
    return () => removeEventListener('pagehide', leave);
  }, [showId]);

  return { state, flush: save };
}
