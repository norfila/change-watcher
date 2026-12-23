import { useEffect, useRef, useState } from 'react';
import { errorCode } from './backend.ts';

export interface Loaded<T> { data: T | null; error: string | null; busy: boolean }

/** Loads whenever `key` changes and drops answers that arrive too late. */
export function useLoad<T>(load: () => Promise<T>, key: string, clear: string): Loaded<T> {
  const [state, setState] = useState<Loaded<T> & { clear: string }>({ data: null, error: null, busy: true, clear });
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    let current = true;
    // Same thing, only refreshed: keep showing it until the new answer is here.
    setState(old => ({ data: old.clear === clear ? old.data : null, error: null, busy: true, clear }));
    latest.current().then(
      data => { if (current) setState({ data, error: null, busy: false, clear }); },
      error => { if (current) setState({ data: null, error: errorCode(error), busy: false, clear }); },
    );
    return () => { current = false; };
  }, [key, clear]);
  return state.clear === clear ? state : { data: null, error: null, busy: true };
}
