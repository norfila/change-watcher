import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type { AddResult, Comparison, FileHistory, Overview, Preferences, Recent, Seen, Side, State } from './types.ts';

/** Everything the window can ask the Rust side for. */
export const backend = {
  loadState: () => invoke<State>('load_state'),
  savePreferences: (preferences: Preferences) => invoke<State>('save_preferences', { preferences }),
  pickFolders: async (title: string) => (await open({ directory: true, multiple: true, title })) ?? [],
  addProjects: (paths: string[]) => invoke<AddResult>('add_projects', { paths }),
  removeProject: (id: string) => invoke<State>('remove_project', { id }),
  setSeen: (id: string, seen: Seen) => invoke<State>('set_seen', { id, seen }),
  setStarred: (id: string, starred: string[]) => invoke<State>('set_starred', { id, starred }),
  /** Either for a fixed number of days, or since the last look as given in `since`. */
  overview: (id: string, since: number | Seen) => invoke<Overview>('overview', typeof since === 'number' ? { id, days: since } : { id, seen: since }),
  workSince: (id: string, seen: Seen) => invoke<Recent>('work_since', { id, seen }),
  recent: (id: string, days: number) => invoke<Recent>('recent', { id, days }),
  fileHistory: (id: string, path: string) => invoke<FileHistory>('file_history', { id, path }),
  compare: (id: string, old: Side, next: Side) => invoke<Comparison>('compare', { id, old, new: next }),
};

export const errorCode = (error: unknown): string =>
  typeof error === 'object' && error && 'code' in error ? String(error.code) : 'unknown';
