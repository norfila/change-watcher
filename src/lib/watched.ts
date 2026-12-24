import { matchesAny } from './patterns.ts';
import type { Change, Preferences, Project } from './types.ts';

export type Group = 'watched' | 'deleted' | 'other' | 'routine';
type Moved = Pick<Change, 'path' | 'oldPath'>;
type Patterns = Pick<Preferences, 'watched' | 'routine'>;

/** A star always counts; a pattern does not if the file is routine, such as a rule in a trash folder. */
export const isWatchedPath = (path: string, project: Pick<Project, 'starred'>, patterns: Patterns) =>
  project.starred.includes(path) || (matchesAny(patterns.watched, path) && !matchesAny(patterns.routine, path));

/** A file that was moved away from a watched place counts too, until the move has been seen. */
export const isWatched = ({ path, oldPath }: Moved, project: Pick<Project, 'starred'>, patterns: Patterns) =>
  isWatchedPath(path, project, patterns) || (oldPath !== null && isWatchedPath(oldPath, project, patterns));

/** The star of a moved file is still on its old path until the move has been seen. */
export const isStarred = ({ path, oldPath }: Moved, starred: string[]) => starred.includes(path) || (oldPath !== null && starred.includes(oldPath));
export const toggleStar = (change: Moved, starred: string[]) =>
  isStarred(change, starred) ? starred.filter(path => path !== change.path && path !== change.oldPath) : [...starred, change.path];

/** Which stars have to move because their files did; the other way round it takes them back. */
export type Move = { from: string; to: string };
export const starMoves = (changes: Moved[], starred: string[]): Move[] =>
  changes.flatMap(({ path, oldPath }) => oldPath !== null && starred.includes(oldPath) && !starred.includes(path) ? [{ from: oldPath, to: path }] : []);
export const moveStars = (starred: string[], moves: Move[]) => starred.map(path => moves.find(({ from }) => from === path)?.to ?? path);

export function groupOf(change: Moved & Pick<Change, 'status' | 'brief'>, project: Pick<Project, 'starred'>, patterns: Patterns): Group {
  if (isWatched(change, project, patterns)) return 'watched';
  const routine = matchesAny(patterns.routine, change.path);
  // A routine note that came and went is no loss.
  if (change.status === 'deleted' && !(change.brief && routine)) return 'deleted';
  return routine ? 'routine' : 'other';
}
