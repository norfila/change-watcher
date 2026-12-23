import type { Change, FileMark, Overview, Seen } from './types.ts';

/** Everything in `overview` counts as seen, uncommitted files included. It has to be the one since the last look. */
export function seenAll(seen: Seen, overview: Overview, now: number): Seen {
  const files: Record<string, FileMark> = {};
  // The new starting point covers what is committed; only uncommitted files still need a mark of their own.
  for (const path of overview.seenOpen) if (seen.files[path]) files[path] = { ...seen.files[path], commit: overview.head, uncommitted: true };
  for (const { path, fingerprint, uncommitted } of overview.changes) if (uncommitted) files[path] = { fingerprint, commit: overview.head, uncommitted };
  return { at: now, commit: overview.head, files };
}

export function seenFile(seen: Seen, overview: Overview, { path, oldPath, fingerprint, uncommitted }: Change): Seen {
  const files = { ...seen.files };
  if (oldPath !== null) delete files[oldPath];
  files[path] = { fingerprint, commit: overview.head, uncommitted };
  return { ...seen, files };
}
