import { useEffect, useRef, useState } from 'react';
import { backend, errorCode } from './backend.ts';
import type { Overview, Project } from './types.ts';
import type { Loaded } from './useLoad.ts';

const AT_ONCE = 4;
const empty: Loaded<Overview> = { data: null, error: null, busy: true };

/** Overviews since the last look, for the whole list. Only what changed is read again. */
export function useOverviews(projects: Project[], refresh: number): Record<string, Loaded<Overview>> {
  const [overviews, setOverviews] = useState<Record<string, Loaded<Overview>>>({});
  const keys = useRef(new Map<string, string>());
  useEffect(() => {
    const queue = projects.filter(project => {
      const key = `${refresh} ${JSON.stringify(project.seen)}`;
      if (keys.current.get(project.id) === key) return false;
      keys.current.set(project.id, key);
      return true;
    });
    if (!queue.length) return;
    setOverviews(old => ({ ...old, ...Object.fromEntries(queue.map(p => [p.id, { ...(old[p.id] ?? empty), busy: true }])) }));
    async function work() {
      for (let project = queue.shift(); project; project = queue.shift()) {
        const { id } = project;
        const key = keys.current.get(id);
        const result = await backend.overview(id, null).then(
          (data): Loaded<Overview> => ({ data, error: null, busy: false }),
          (error): Loaded<Overview> => ({ data: null, error: errorCode(error), busy: false }),
        );
        if (keys.current.get(id) === key) setOverviews(old => ({ ...old, [id]: result }));
      }
    }
    for (let n = 0; n < AT_ONCE; n += 1) void work();
  }, [projects, refresh]);
  return overviews;
}
