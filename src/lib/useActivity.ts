import { useEffect, useRef, useState } from 'react';
import { backend } from './backend.ts';
import type { Moment, Project } from './types.ts';

const AT_ONCE = 4;
export const ACTIVITY_DAYS = 14;

/** All commits of the last two weeks by project, seen or not. Only read while the news are on the screen. A project that can't be read is missing; the news say why. */
export function useActivity(active: boolean, projects: Project[], refresh: number): Record<string, Moment[]> {
  const [activity, setActivity] = useState<Record<string, Moment[]>>({});
  const keys = useRef(new Map<string, string>());
  useEffect(() => {
    if (!active) return;
    const queue = projects.filter(({ id, path }) => {
      const key = `${refresh} ${path}`;
      if (keys.current.get(id) === key) return false;
      keys.current.set(id, key);
      return true;
    });
    async function work() {
      for (let project = queue.shift(); project; project = queue.shift()) {
        const { id } = project;
        const key = keys.current.get(id);
        const commits = await backend.activity(id, ACTIVITY_DAYS).catch(() => []);
        if (keys.current.get(id) === key) setActivity(old => ({ ...old, [id]: commits }));
      }
    }
    for (let n = 0; n < AT_ONCE; n += 1) void work();
  }, [active, projects, refresh]);
  return activity;
}
