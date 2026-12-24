import type { BranchWork, Change, Seen, Unread } from '../lib/types.ts';

/** The file on the right-hand side and how the comparison starts. */
export interface Selection {
  path: string;
  oldPath: string | null;
  origin:
    /** `unreadSince`: it was marked as seen at that time without ever being opened. */
    | { kind: 'start'; base: string | null; undone: boolean; brief?: boolean; unreadSince: number | null }
    | { kind: 'commit'; id: string; subject: string }
    /** From the last version that has a pinned sentence. */
    | { kind: 'pin'; base: string; text: string }
    /** Another branch, from where it split off (`apart`: it never did) to its newest commit. */
    | { kind: 'branch'; name: string; here: string; base: string | null; tip: string; apart: boolean }
    | { kind: 'previous' };
}
export type Select = (selection: Selection) => void;

export const selectUnread = (path: string, { base, oldPath, at }: Unread): Selection => ({ path, oldPath, origin: { kind: 'start', base, undone: false, unreadSince: at } });

/** A file that was skipped before is compared with the version from before that, so that nothing is missing. */
export function selectChange(change: Change, seen: Seen): Selection {
  const skipped = change.undone ? undefined : seen.unread[change.path];
  return skipped ? selectUnread(change.path, skipped)
    : { path: change.path, oldPath: change.oldPath, origin: { kind: 'start', base: change.base, undone: change.undone, brief: change.brief, unreadSince: null } };
}

export const selectOnBranch = ({ path, oldPath }: Change, name: string, here: string, { base, tip, split }: BranchWork): Selection =>
  ({ path, oldPath, origin: { kind: 'branch', name, here, base, tip, apart: split === null } });
