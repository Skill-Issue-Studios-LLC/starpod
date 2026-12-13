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
  const stored = useRef({ body: JSON.stringify(draft), draft });
  const chain = useRef<Promise<ShowSettings | null>>(Promise.resolve(draft));
  const writing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>();

  latest.current = draft;

  function save(): Promise<ShowSettings | null> {
    clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      const current = latest.current;
      const body = JSON.stringify(current);
      if (body === stored.current.body) {
        setState('saved');
        return current;
      }
      writing.current = true;
      const response = await fetch(`/api/shows/${showId}/draft`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body
      }).catch(() => null);
      writing.current = false;
      if (response?.ok) {
        stored.current = { body, draft: current };
        if (JSON.stringify(latest.current) === body) setState('saved');
        return current;
      }
      setState('error');
      timer.current = setTimeout(save, RETRY_MS);
      return null;
    });
    return chain.current;
  }

  useEffect(() => {
    clearTimeout(timer.current);
    // Back to what is stored, with nothing on its way: nothing to send.
    if (!writing.current && JSON.stringify(draft) === stored.current.body) {
      setState('saved');
      return;
    }
    setState('saving');
    timer.current = setTimeout(save, WAIT_MS);
  }, [draft]);

  // Leaving with an edit not yet sent: send it now.
  useEffect(() => {
    const leave = () => {
      if (JSON.stringify(latest.current) !== stored.current.body) {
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
