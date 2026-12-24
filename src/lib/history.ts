import type { Commit } from './types.ts';

export interface Block { key: string; area: string; commits: Commit[]; files: string[]; from: number; to: number }

/** A longer pause, in seconds, begins a new block of work. */
export const PAUSE = 60 * 60;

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

/** Local calendar day as a number that can be subtracted. */
export const dayOf = (date: Date) => Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
