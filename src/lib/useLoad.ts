import { useEffect, useRef, useState } from 'react';
import { errorCode } from './backend.ts';
import { answers } from './answers.ts';

export interface Loaded<T> { data: T | null; error: string | null; busy: boolean }

/**
 * Loads whenever `key` changes and drops answers that arrive too late. Without a key it waits.
 * With a name in `keep`, the last answer for each `clear` outlives the page: it is there at once
 * the next time, and it is only loaded again if the key is another one by then, or, after a
 * failure, with the next `again`.
 */
export function useLoad<T>(load: () => Promise<T>, key: string | null, clear: string, keep?: string, again?: number): Loaded<T> {
  const name = keep === undefined ? null : `${keep} ${clear}`;
  const known = () => name === null ? undefined : answers.get<T>(name);
  const [state, setState] = useState<Loaded<T> & { clear: string }>(() => ({ data: known()?.data ?? null, error: null, busy: true, clear }));
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    let current = true;
    const old = known();
    if (key === null || old?.key === key) {
      setState(now => ({ data: old ? old.data : now.clear === clear ? now.data : null, error: null, busy: key === null, clear }));
      return;
    }
    // Same thing, only refreshed: keep showing it until the new answer is here.
    setState(now => ({ data: now.clear === clear && now.data !== null ? now.data : old?.data ?? null, error: null, busy: true, clear }));
    (name === null ? latest.current() : answers.load(name, key, () => latest.current())).then(
      data => { if (current) setState({ data, error: null, busy: false, clear }); },
      error => { if (current) setState({ data: null, error: errorCode(error), busy: false, clear }); },
    );
    return () => { current = false; };
  }, [key, clear, name, again]);
  return state.clear === clear ? state : { data: known()?.data ?? null, error: null, busy: true };
}
