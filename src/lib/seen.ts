import type { Change, FileMark, Overview, Seen } from './types.ts';

/** Everything as it is shown in `overview` counts as seen, uncommitted files included. */
export function seenAll(seen: Seen, overview: Overview, now: number): Seen {
  const listed = new Set(overview.changes.map(change => change.path));
  const files: Record<string, FileMark> = {};
  // Files ticked off earlier are not listed any more, but still count.
  for (const [path, mark] of Object.entries(seen.files)) if (!listed.has(path)) files[path] = { ...mark, commit: overview.head };
  for (const { path, fingerprint, uncommitted } of overview.changes) if (uncommitted) files[path] = { fingerprint, commit: overview.head };
  return { at: now, commit: overview.head, files };
}

export const seenFile = (seen: Seen, overview: Overview, change: Change): Seen =>
  ({ ...seen, files: { ...seen.files, [change.path]: { fingerprint: change.fingerprint, commit: overview.head } } });
