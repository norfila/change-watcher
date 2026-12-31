export type Layout = 'inline' | 'split';
export type FileView = 'list' | 'tree';
export interface Preferences { language: string; theme: string; layout: Layout; files: FileView; commitNames: boolean; fileLife: boolean; colorNames: boolean; hideZeros: boolean; watched: string[]; routine: string[]; reports: string[]; panes: Panes }
/** Widths the user has chosen, in pixels. */
export type Panes = Partial<Record<'sidebar' | 'list' | 'split' | 'watched', number>>;
export interface FileMark { fingerprint: string; commit: string | null; uncommitted: boolean }
/** A watched file that was marked as seen without being opened. */
export interface Unread { base: string | null; oldPath: string | null; at: number; opened: boolean }
export interface Seen {
  at: number | null; commit: string | null; files: Record<string, FileMark>;
  /** Files whose comparison was on the screen since then, with the fingerprint they had. */
  opened: Record<string, string>;
  unread: Record<string, Unread>;
}
export interface Project { id: string; name: string; path: string; starred: string[]; seen: Seen; pins: Pin[]; newsHidden: boolean }
/** A sentence that has to stay in a file. */
export interface Pin { path: string; text: string; at: number }
export type Found = 'here' | 'missing' | 'fileGone' | 'unreadable';
/** The newest version with a lost sentence, and the commit that took it out, if there is one. */
export interface Trace { last: Version; lost: Version | null }
/** `ownOrder`: the user arranged the projects; otherwise they are sorted by name. */
export interface State { preferences: Preferences; projects: Project[]; ownOrder: boolean }
export type Status = 'added' | 'deleted' | 'modified' | 'renamed' | 'untracked' | 'conflict';
export interface Change {
  path: string; oldPath: string | null; status: Status; uncommitted: boolean;
  commits: number; base: string | null; fingerprint: string;
  /** Ticked off, and since then set back to how it was at the start. */
  undone: boolean;
  /** Created and deleted since the start; `base` is then the last commit that had the file. */
  brief: boolean;
}
export interface Overview {
  branch: string | null; head: string | null; base: string | null; startLost: boolean;
  commits: number; uncommitted: number; changes: Change[];
  /** Files that are not listed because they are ticked off, but still uncommitted. */
  seenOpen: string[];
}
/** A branch the project folder is not on; `id` is its full name. */
export interface Branch { id: string; name: string; remote: boolean }
/** What a branch changed since it split off. Without a common commit `split` is `null`, and `base` is the newest commit of the current branch. */
export interface BranchWork { tip: string; base: string | null; split: number | null; commits: number; behind: number; changes: Change[] }
export interface FileTouch { path: string; oldPath: string | null; status: Status }
/** A commit without its files. */
export interface Moment { id: string; time: number; subject: string }
export interface Commit extends Moment {
  author: string; helpers: string[];
  merge: boolean; files: FileTouch[]; fileCount: number;
}
/** `message` is what follows the first line. */
export interface CommitDetails extends Commit { message: string }
/** Lines that changed in a file over many commits. `bulk`: of those, what came or went with many files at once. `again`: lines that were new in this time and were replaced or removed again, in `againCommits` commits. */
export interface FileChurn { path: string; base: string | null; oldPath: string | null; gone: boolean; commits: number; added: number; removed: number; bulk: number; again: number; againCommits: number }
export interface Churn { files: FileChurn[]; cut: boolean }
export interface Recent { commits: Commit[]; cut: boolean }
/** A branch or tag; `head` is the working folder when it is on no branch. */
export interface GraphLabel { kind: 'head' | 'branch' | 'remote' | 'tag'; name: string; current: boolean }
export interface GraphNode { id: string; parents: string[]; time: number; subject: string; author: string; helpers: string[]; labels: GraphLabel[] }
/** Newest first, and every commit before its parents. */
export interface Graph { nodes: GraphNode[]; head: string | null; cut: boolean }
export interface Version { commit: string; path: string; time: number; subject: string; deleted: boolean }
export interface FileHistory { uncommitted: boolean; versions: Version[] }
export type Rev = { kind: 'disk' } | { kind: 'nothing' } | { kind: 'commit'; id: string } | { kind: 'before'; id: string };
export interface Side { rev: Rev; path: string }
export interface Segment { kind: 'same' | 'added' | 'removed'; text: string }
export interface Row { old: number | null; new: number | null; segments: Segment[] }
export interface Comparison {
  kind: 'text' | 'same' | 'binary' | 'tooLarge' | 'protected';
  added: number; removed: number; edited: number; rows: Row[];
}
export interface LineCount { added: number; removed: number }
/** A file and what it is compared with; `null` means it did not exist. `to` is the commit it is compared up to instead of the file on disk. */
export interface Since { path: string; oldPath: string | null; base: string | null; to: string | null }
/** A commit that changed a file; `commit` is `null` for work that is not committed yet. */
export interface Step { commit: string | null; time: number; subject: string; author: string }
/** By line, the place in `steps`; `null` if the line was, or still is, elsewhere in the file. */
export interface Origins { steps: Step[]; added: (number | null)[]; removed: (number | null)[] }
/** How a file may be opened: with its own program, only as text because it could run, or not at all. */
export type Opening = 'document' | 'text' | 'other' | 'folder' | 'gone';
export interface AddResult { state: State; added: string[]; skipped: { path: string; code: string }[] }
