// Every edit saves the draft: debounced while typing, in order, retried
// on failure. `flush` waits for the latest draft to be stored, for the
// buttons that build what the server holds.
import { useEffect, useRef, useState } from 'preact/hooks';

import type { ShowSettings } from '../../server/model';

export type SaveState = 'saved' | 'saving' | 'error';

const WAIT_MS = 600;
const RETRY_MS = 3000;

export function useAutosave(showId: string, draft: ShowSettings) {
  const [state, setState] = useState<SaveState>('saved');
  const latest = useRef(draft);
  const stored = useRef(JSON.stringify(draft));
  const chain = useRef<Promise<void>>(Promise.resolve());
  const timer = useRef<ReturnType<typeof setTimeout>>();

  latest.current = draft;

  function save(): Promise<void> {
    clearTimeout(timer.current);
    chain.current = chain.current.then(async () => {
      const body = JSON.stringify(latest.current);
      if (body === stored.current) return;
      const response = await fetch(`/api/shows/${showId}/draft`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body
      }).catch(() => null);
      if (response?.ok) {
        stored.current = body;
        if (JSON.stringify(latest.current) === body) setState('saved');
      } else {
        setState('error');
        timer.current = setTimeout(save, RETRY_MS);
      }
    });
    return chain.current;
  }

  useEffect(() => {
    if (JSON.stringify(draft) === stored.current) return;
    setState('saving');
    clearTimeout(timer.current);
    timer.current = setTimeout(save, WAIT_MS);
  }, [draft]);

  // Leaving with an edit not yet sent: send it now.
  useEffect(() => {
    const leave = () => {
      if (JSON.stringify(latest.current) !== stored.current) {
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
