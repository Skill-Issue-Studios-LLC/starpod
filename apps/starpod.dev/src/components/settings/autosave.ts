// Every edit saves the draft: debounced while typing, in order, retried
// on failure. `flush` waits for the latest draft to be stored, for the
// buttons that build what the server holds, and answers with the draft
// it stored, or null when the save failed.
import { useEffect, useRef, useState } from 'preact/hooks';

import type { ShowSettings } from '../../server/model';

export type SaveState = 'saved' | 'saving' | 'error';

const WAIT_MS = 600;
const RETRY_MS = 3000;

export function useAutosave(showId: string, draft: ShowSettings) {
  const [state, setState] = useState<SaveState>('saved');
  const latest = useRef(draft);
  /**
   * The body the server is known to hold. Unknown (null) after a failed
   * save: the request may have landed without its answer reaching us.
   */
  const stored = useRef<string | null>(JSON.stringify(draft));
  const chain = useRef<Promise<ShowSettings | null>>(Promise.resolve(draft));
  /** The body of the save on its way, if one is. */
  const sending = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  latest.current = draft;

  function save(): Promise<ShowSettings | null> {
    clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      const current = latest.current;
      const body = JSON.stringify(current);
      if (body === stored.current) {
        setState('saved');
        return current;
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
        if (JSON.stringify(latest.current) === body) setState('saved');
        return current;
      }
      stored.current = null;
      setState('error');
      timer.current = setTimeout(save, RETRY_MS);
      return null;
    });
    return chain.current;
  }

  useEffect(() => {
    clearTimeout(timer.current);
    // Back to what is stored, with nothing on its way: nothing to send.
    if (sending.current === null && JSON.stringify(draft) === stored.current) {
      setState('saved');
      return;
    }
    setState('saving');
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
