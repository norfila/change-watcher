import { useCallback, useLayoutEffect, useState } from 'react';
import type { RefObject } from 'react';

/** What the pages remember as long as the app is open: filters, periods, open files, folded groups, places in a list. */
const kept = new Map<string, unknown>();
export const keep = (name: string, value: unknown) => { kept.set(name, value); };

/** Like `useState`, but coming back to a page finds the value again. */
export function useKept<T>(name: string, initial: T | (() => T)) {
  const [value, set] = useState<T>(() => kept.has(name) ? kept.get(name) as T : initial instanceof Function ? initial() : initial);
  const change = useCallback((next: T | ((old: T) => T)) => set(old => {
    const value = next instanceof Function ? next(old) : next;
    kept.set(name, value);
    return value;
  }), [name]);
  return [value, change] as const;
}

/** Keeps the place in what scrolls. `ready`: its content is there. */
export function useKeptScroll(name: string, box: RefObject<HTMLElement | null>, ready: boolean) {
  useLayoutEffect(() => {
    const element = box.current;
    if (!element || !ready) return;
    element.scrollTop = Number(kept.get(name) ?? 0);
    const note = () => kept.set(name, element.scrollTop);
    element.addEventListener('scroll', note);
    return () => element.removeEventListener('scroll', note);
  }, [name, box, ready]);
}
