import type { Commit } from './types.ts';

export interface Block { key: string; area: string; commits: Commit[]; files: string[]; from: number; to: number }

const PAUSE = 60 * 60;

/** The folder (two levels at most) in which a commit changed the most files. */
export function areaOf(paths: string[]): string {
  const counts = new Map<string, number>();
  for (const path of paths) {
    const folders = path.split('/').slice(0, -1).slice(0, 2).join('/');
    counts.set(folders, (counts.get(folders) ?? 0) + 1);
  }
  let best = '';
  let most = 0;
  for (const [area, count] of counts) if (count > most) [best, most] = [area, count];
  return best;
}

/** Joins commits in the same area until there is a pause of an hour. Newest first. */
export function groupIntoBlocks(commits: Commit[]): Block[] {
  const blocks: Block[] = [];
  const open = new Map<string, Block>();
  for (const commit of commits.toSorted((a, b) => b.time - a.time)) {
    const paths = commit.files.map(file => file.path);
    const area = areaOf(paths);
    let block = open.get(area);
    if (!block || block.from - commit.time > PAUSE) {
      block = { key: commit.id, area, commits: [], files: [], from: commit.time, to: commit.time };
      open.set(area, block);
      blocks.push(block);
    }
    block.commits.push(commit);
    block.from = commit.time;
    for (const path of paths) if (!block.files.includes(path)) block.files.push(path);
  }
  return blocks;
}

export interface HeatRow { path: string; days: number[]; total: number }

/** Local calendar day as a number that can be subtracted. */
export const dayOf = (date: Date) => Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);

/** Commits per file or folder and day. The last column is today. */
export function heatMap(commits: Commit[], days: number, by: 'files' | 'folders', skip: (path: string) => boolean, today = new Date()): HeatRow[] {
  const last = dayOf(today);
  const rows = new Map<string, HeatRow>();
  for (const commit of commits) {
    const column = days - 1 - (last - dayOf(new Date(commit.time * 1000)));
    if (column < 0 || column >= days) continue;
    const kept = commit.files.map(file => file.path).filter(path => !skip(path));
    const keys = by === 'files' ? kept : kept.map(path => areaOf([path]));
    for (const key of new Set(keys)) {
      let row = rows.get(key);
      if (!row) rows.set(key, row = { path: key, days: Array(days).fill(0), total: 0 });
      row.days[column] += 1;
      row.total += 1;
    }
  }
  return [...rows.values()].sort((a, b) => b.total - a.total || a.path.localeCompare(b.path));
}
