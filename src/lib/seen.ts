import type { Change, FileMark, Overview, Seen, Unread } from './types.ts';

/** Opened means: its comparison was on the screen in the version the file has now. */
export const isOpened = (seen: Seen, change: Change) => seen.opened[change.path] === change.fingerprint;

/** Everything in `overview` counts as seen, uncommitted files included. It has to be the one since the last look.
    Watched files that were never opened are remembered, so that they can still be read later. */
export function seenAll(seen: Seen, overview: Overview, now: number, watched: (change: Change) => boolean): Seen {
  const files: Record<string, FileMark> = {};
  // The new starting point covers what is committed; only uncommitted files still need a mark of their own.
  for (const path of overview.seenOpen) if (seen.files[path]) files[path] = { ...seen.files[path], commit: overview.head, uncommitted: true };
  for (const { path, fingerprint, uncommitted } of overview.changes) if (uncommitted) files[path] = { fingerprint, commit: overview.head, uncommitted };
  const unread: Record<string, Unread> = {};
  for (const change of overview.changes) if (watched(change) && !isOpened(seen, change)) unread[change.path] = { base: change.base, oldPath: change.oldPath, at: now, opened: false };
  // What was skipped before keeps its older starting point.
  for (const [path, entry] of Object.entries(seen.unread)) if (!entry.opened) unread[path] = entry;
  return { at: now, commit: overview.head, files, opened: {}, unread };
}

/** Whether "Mark all as seen" would change anything. Commits can be new without a file that differs, for example when one took back the other. */
export const canMarkAll = ({ changes, commits, startLost }: Overview) => changes.length > 0 || commits > 0 || startLost;

/** As if everything up to this commit was seen and nothing after it, so that only uncommitted work is new, ticked off or not. */
export const seenUpTo = (commit: string | null): Seen => ({ at: 1, commit, files: {}, opened: {}, unread: {} });

/** What "Mark all as seen" is about to let through. */
export function receipt(seen: Seen, overview: Overview, watched: (change: Change) => boolean) {
  const closed = overview.changes.filter(change => !isOpened(seen, change));
  return { files: overview.changes.length, opened: overview.changes.length - closed.length, unread: closed.filter(watched).length };
}

const without = <T>(record: Record<string, T>, ...paths: (string | null)[]) =>
  Object.fromEntries(Object.entries(record).filter(([path]) => !paths.includes(path)));

export const seenFile = (seen: Seen, overview: Overview, { path, oldPath, fingerprint, uncommitted }: Change): Seen => ({
  ...seen,
  files: { ...without(seen.files, oldPath), [path]: { fingerprint, commit: overview.head, uncommitted } },
  opened: without(seen.opened, path),
  unread: without(seen.unread, path, oldPath),
});

export const openedFile = (seen: Seen, path: string, change: Change | undefined): Seen => ({
  ...seen,
  opened: change ? { ...seen.opened, [path]: change.fingerprint } : seen.opened,
  unread: seen.unread[path] ? { ...seen.unread, [path]: { ...seen.unread[path], opened: true } } : seen.unread,
});

/** Takes one file off the list of unread ones, or all of them. */
export const forgetUnread = (seen: Seen, path?: string): Seen => ({ ...seen, unread: path === undefined ? {} : without(seen.unread, path) });

/** The overview as it will be once it has been read again, so that a ticked file is gone at once.
    `at` is the last look the overview was made for. */
export function settled(overview: Overview, at: number | null, seen: Seen): Overview {
  if (seen.at !== null && (at === null || seen.at > at)) return { ...overview, base: overview.head, commits: 0, changes: [], seenOpen: Object.keys(seen.files) };
  const isTicked = (change: Change) => seen.files[change.path]?.fingerprint === change.fingerprint;
  const ticked = overview.changes.filter(isTicked);
  if (!ticked.length) return overview;
  return {
    ...overview,
    changes: overview.changes.filter(change => !isTicked(change)),
    seenOpen: [...overview.seenOpen, ...ticked.filter(change => change.uncommitted).map(change => change.path)],
  };
}
