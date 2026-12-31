import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type { AddResult, Branch, BranchWork, Churn, CommitDetails, Comparison, FileHistory, Found, Graph, LineCount, Moment, Opening, Origins, Overview, Pin, Preferences, Recent, Seen, Side, Since, State, Trace } from './types.ts';

/** Everything the window can ask the Rust side for. */
export const backend = {
  /** The window is hidden until then. */
  showWindow: () => invoke<void>('show_window'),
  loadState: () => invoke<State>('load_state'),
  savePreferences: (preferences: Preferences) => invoke<State>('save_preferences', { preferences }),
  pickFolders: async (title: string) => (await open({ directory: true, multiple: true, title })) ?? [],
  addProjects: (paths: string[]) => invoke<AddResult>('add_projects', { paths }),
  /** An empty name brings back the folder's name. */
  renameProject: (id: string, name: string) => invoke<State>('rename_project', { id, name }),
  setNewsHidden: (id: string, hidden: boolean) => invoke<State>('set_news_hidden', { id, hidden }),
  /** Without an order they are sorted by name again. */
  arrangeProjects: (order: string[] | null) => invoke<State>('arrange_projects', { order }),
  removeProject: (id: string) => invoke<State>('remove_project', { id }),
  /** `starred`: the stars, if some of them moved along with their files. */
  setSeen: (id: string, seen: Seen, starred: string[] | null) => invoke<State>('set_seen', { id, seen, starred }),
  setStarred: (id: string, starred: string[]) => invoke<State>('set_starred', { id, starred }),
  setPins: (id: string, pins: Pin[]) => invoke<State>('set_pins', { id, pins }),
  /** One answer for each path. */
  findSentence: (id: string, text: string, paths: string[]) => invoke<Found[]>('find_sentence', { id, text, paths }),
  traceSentence: (id: string, text: string, path: string) => invoke<Trace | null>('trace_sentence', { id, text, path }),
  listFiles: (id: string) => invoke<string[]>('list_files', { id }),
  /** Either for a fixed number of days, or since the last look as given in `since`. */
  overview: (id: string, since: number | Seen) => invoke<Overview>('overview', typeof since === 'number' ? { id, days: since } : { id, seen: since }),
  /** Lines removed or rewritten, by file, for the same time as `overview`. */
  removedLines: (id: string, since: number | Seen) => invoke<Record<string, number>>('removed_lines', typeof since === 'number' ? { id, days: since } : { id, seen: since }),
  workSince: (id: string, seen: Seen) => invoke<Recent>('work_since', { id, seen }),
  recent: (id: string, days: number) => invoke<Recent>('recent', { id, days }),
  /** The commits of `recent` without merges and files; much faster. */
  activity: (id: string, days: number) => invoke<Moment[]>('activity', { id, days }),
  churn: (id: string, days: number) => invoke<Churn>('churn', { id, days }),
  branches: (id: string) => invoke<Branch[]>('branches', { id }),
  branchWork: (id: string, branch: string) => invoke<BranchWork>('branch_work', { id, branch }),
  graph: (id: string) => invoke<Graph>('graph', { id }),
  commit: (id: string, commit: string) => invoke<CommitDetails>('commit', { id, commit }),
  /** Up to the commit `to`, or up to the file on disk. */
  fileHistory: (id: string, path: string, to: string | null) => invoke<FileHistory>('file_history', { id, path, to }),
  /** Lines each of those commits added and removed, by commit. Commits without a text to compare are missing. */
  versionCounts: (id: string, path: string, to: string | null) => invoke<Record<string, LineCount>>('version_counts', { id, path, to }),
  /** The numbers `compare` has, for many files at once. Files without a text to compare are missing. */
  lineCounts: (id: string, files: Since[]) => invoke<Record<string, LineCount>>('line_counts', { id, files }),
  /** The commit behind each changed line of the comparison; `null` if it can't be found out. */
  origins: (id: string, file: Since) => invoke<Origins | null>('origins', { id, file }),
  opening: (id: string, path: string) => invoke<Opening>('opening', { id, path }),
  openFile: (id: string, path: string) => invoke<void>('open_file', { id, path }),
  showInFolder: (id: string, path: string) => invoke<void>('show_in_folder', { id, path }),
  openProject: (id: string) => invoke<void>('open_project', { id }),
  compare: (id: string, old: Side, next: Side) => invoke<Comparison>('compare', { id, old, new: next }),
};

export const errorCode = (error: unknown): string =>
  typeof error === 'object' && error && 'code' in error ? String(error.code) : 'unknown';
