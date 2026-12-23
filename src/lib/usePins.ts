import { useEffect, useMemo, useRef, useState } from 'react';
import { backend } from './backend.ts';
import type { Pin, Preferences, Project, Trace } from './types.ts';
import { isWatchedPath } from './watched.ts';

export interface PinCheck {
  pin: Pin;
  /** `elsewhere`: no longer in its file, but in the watched file `where`. `unknown`: the file can't be read, which says nothing. */
  state: 'here' | 'elsewhere' | 'gone' | 'unknown';
  where: string | null;
  fileGone: boolean;
  trace: Trace | null;
}
type Patterns = Pick<Preferences, 'watched' | 'routine'>;

export const samePin = (a: Pin, b: Pin) => a.path === b.path && a.text === b.text;
/** What the user has to know about; the rest is only listed. */
export const needsLook = (check: PinCheck) => check.state === 'gone' || check.state === 'elsewhere';

export const watchedFiles = async (project: Project, patterns: Patterns) =>
  (await backend.listFiles(project.id)).filter(path => isWatchedPath(path, project, patterns));

async function check(project: Project, patterns: Patterns): Promise<PinCheck[]> {
  const { id } = project;
  let watched: Promise<string[]> | undefined;
  const checks: PinCheck[] = [];
  for (const pin of project.pins) {
    const [own] = await backend.findSentence(id, pin.text, [pin.path]);
    const quiet = { pin, where: null, fileGone: false, trace: null };
    if (own === 'here') { checks.push({ ...quiet, state: 'here' }); continue; }
    if (own === 'unreadable') { checks.push({ ...quiet, state: 'unknown' }); continue; }
    const others = (await (watched ??= watchedFiles(project, patterns))).filter(path => path !== pin.path);
    const where = others[(await backend.findSentence(id, pin.text, others)).indexOf('here')] ?? null;
    checks.push({ pin, state: where === null ? 'gone' : 'elsewhere', where, fileGone: own === 'fileGone', trace: await backend.traceSentence(id, pin.text, pin.path) });
  }
  return checks;
}

/** Checks the pinned sentences of all projects whenever the projects are read, whatever is on the screen. */
export function usePins(projects: Project[], refresh: number, patterns: Patterns | undefined): Record<string, PinCheck[]> {
  const [checks, setChecks] = useState<Record<string, PinCheck[]>>({});
  const keys = useRef(new Map<string, string>());
  useEffect(() => {
    if (!patterns) return;
    for (const project of projects) {
      const { id, pins, starred } = project;
      const key = JSON.stringify([pins, pins.length && [refresh, starred, patterns.watched, patterns.routine]]);
      if (keys.current.get(id) === key) continue;
      keys.current.set(id, key);
      // A project that can't be read has its own message; its sentences are not known to be gone.
      void check(project, patterns).catch(() => pins.map((pin): PinCheck => ({ pin, state: 'unknown', where: null, fileGone: false, trace: null })))
        .then(result => { if (keys.current.get(id) === key) setChecks(old => ({ ...old, [id]: result })); });
    }
  }, [projects, refresh, patterns]);
  // A sentence that was just unpinned leaves at once, not only after the next check.
  return useMemo(() => Object.fromEntries(projects.map(({ id, pins }) => [id, (checks[id] ?? []).filter(check => pins.some(pin => samePin(pin, check.pin)))])), [projects, checks]);
}
