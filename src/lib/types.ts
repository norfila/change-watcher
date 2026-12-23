export type Layout = 'inline' | 'split';
export type FileView = 'list' | 'tree';
export interface Preferences { language: string; theme: string; layout: Layout; files: FileView; watched: string[]; routine: string[]; reports: string[]; panes: Panes }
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
export interface Project { id: string; name: string; path: string; starred: string[]; seen: Seen; pins: Pin[] }
/** A sentence that has to stay in a file. */
export interface Pin { path: string; text: string; at: number }
export type Found = 'here' | 'missing' | 'fileGone' | 'unreadable';
/** The newest version with a lost sentence, and the commit that took it out, if there is one. */
export interface Trace { last: Version; lost: Version | null }
export interface State { preferences: Preferences; projects: Project[] }
export type Status = 'added' | 'deleted' | 'modified' | 'renamed' | 'untracked' | 'conflict';
export interface Change {
  path: string; oldPath: string | null; status: Status; uncommitted: boolean;
  commits: number; base: string | null; fingerprint: string;
  /** Ticked off, and since then set back to how it was at the start. */
  undone: boolean;
}
export interface Overview {
  branch: string | null; head: string | null; base: string | null; startLost: boolean;
  commits: number; uncommitted: number; changes: Change[];
  /** Files that are not listed because they are ticked off, but still uncommitted. */
  seenOpen: string[];
}
export interface FileTouch { path: string; oldPath: string | null; status: Status }
export interface Commit {
  id: string; time: number; subject: string; author: string; helpers: string[];
  merge: boolean; files: FileTouch[]; fileCount: number;
}
export interface Recent { commits: Commit[]; cut: boolean }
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
/** A file and what it is compared with; `null` means it did not exist. */
export interface Since { path: string; oldPath: string | null; base: string | null }
/** How a file may be opened: with its own program, only as text because it could run, or not at all. */
export type Opening = 'document' | 'text' | 'other' | 'folder' | 'gone';
export interface AddResult { state: State; added: string[]; skipped: { path: string; code: string }[] }
