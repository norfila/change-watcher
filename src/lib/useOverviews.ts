import { useEffect, useMemo, useRef, useState } from 'react';
import { backend, errorCode } from './backend.ts';
import { settled } from './seen.ts';
import type { Overview, Project } from './types.ts';
import type { Loaded } from './useLoad.ts';

const AT_ONCE = 4;
/** `at` is the last look the overview was made for. */
type Read = Loaded<Overview> & { at: number | null };
const empty: Read = { data: null, error: null, busy: true, at: null };

/** Overviews since the last look, for the whole list. Only what changed is read again. */
export function useOverviews(projects: Project[], refresh: number): Record<string, Loaded<Overview>> {
  const [overviews, setOverviews] = useState<Record<string, Read>>({});
  const keys = useRef(new Map<string, string>());
  useEffect(() => {
    const queue = projects.filter(project => {
      const key = `${refresh} ${JSON.stringify([project.seen.at, project.seen.commit, project.seen.files])}`;
      if (keys.current.get(project.id) === key) return false;
      keys.current.set(project.id, key);
      return true;
    });
    if (!queue.length) return;
    setOverviews(old => ({ ...old, ...Object.fromEntries(queue.map(p => [p.id, { ...(old[p.id] ?? empty), busy: true }])) }));
    async function work() {
      for (let project = queue.shift(); project; project = queue.shift()) {
        const { id, seen } = project;
        const { at } = seen;
        const key = keys.current.get(id);
        const result = await backend.overview(id, seen).then(
          (data): Read => ({ data, error: null, busy: false, at }),
          (error): Read => ({ data: null, error: errorCode(error), busy: false, at }),
        );
        if (keys.current.get(id) === key) setOverviews(old => ({ ...old, [id]: result }));
      }
    }
    for (let n = 0; n < AT_ONCE; n += 1) void work();
  }, [projects, refresh]);
  return useMemo(() => Object.fromEntries(projects.flatMap(({ id, seen }) => {
    const read = overviews[id];
    return read ? [[id, { ...read, data: read.data && settled(read.data, read.at, seen) }]] : [];
  })), [projects, overviews]);
}
