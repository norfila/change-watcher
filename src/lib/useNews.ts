import { useEffect, useRef, useState } from 'react';
import { backend, errorCode } from './backend.ts';
import { newEntries } from './news.ts';
import type { Entry } from './news.ts';
import { matchesAny } from './patterns.ts';
import type { Change, Commit, Overview, Project } from './types.ts';
import type { Loaded } from './useLoad.ts';

export interface Report { change: Change; entries: Entry[] }
export interface ProjectNews { commits: Commit[]; cut: boolean; reports: Report[] }

const AT_ONCE = 4;

async function read(project: Project, overview: Overview, reports: Change[]): Promise<ProjectNews> {
  const { id, seen } = project;
  const work = overview.commits ? await backend.workSince(id, seen) : { commits: [], cut: false };
  const texts: Report[] = [];
  for (const change of reports) {
    const old = change.base ? { rev: { kind: 'commit' as const, id: change.base }, path: change.oldPath ?? change.path } : { rev: { kind: 'nothing' as const }, path: change.path };
    // One unreadable report must not hide the rest of the news; the file is listed without text.
    const comparison = await backend.compare(id, old, { rev: { kind: 'disk' }, path: change.path }).catch(() => null);
    texts.push({ change, entries: comparison?.kind === 'text' ? newEntries(comparison.rows) : [] });
  }
  return { ...work, reports: texts };
}

/** Commits and new text in reports since the last look. Only read while the news are on the screen. */
export function useNews(active: boolean, projects: Project[], overviews: Record<string, Loaded<Overview>>, patterns: string[]): Record<string, Loaded<ProjectNews>> {
  const [news, setNews] = useState<Record<string, Loaded<ProjectNews>>>({});
  const keys = useRef(new Map<string, string>());
  useEffect(() => {
    if (!active) return;
    const queue = projects.flatMap(project => {
      const overview = overviews[project.id]?.data;
      if (!overview) return [];
      const reports = overview.changes.filter(change => change.status !== 'deleted' && matchesAny(patterns, change.path));
      const key = JSON.stringify([project.seen.at, project.seen.commit, overview.head, reports.map(({ path, fingerprint, base }) => [path, fingerprint, base])]);
      if (keys.current.get(project.id) === key) return [];
      keys.current.set(project.id, key);
      return [{ project, overview, reports, key }];
    });
    async function work() {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const { project: { id }, key } = job;
        const result = await read(job.project, job.overview, job.reports).then(
          (data): Loaded<ProjectNews> => ({ data, error: null, busy: false }),
          (error): Loaded<ProjectNews> => ({ data: null, error: errorCode(error), busy: false }),
        );
        if (keys.current.get(id) !== key) continue;
        // Try again with the next refresh.
        if (result.error) keys.current.delete(id);
        setNews(old => ({ ...old, [id]: result }));
      }
    }
    for (let n = 0; n < AT_ONCE; n += 1) void work();
  }, [active, projects, overviews, patterns]);
  return news;
}
