import { PAUSE, dayOf } from './history.ts';
import type { Moment } from './types.ts';

/** Commits without a longer pause between them, oldest first. */
export interface Stretch { from: number; to: number; commits: Moment[] }

const dayOfCommit = (commit: Moment) => dayOf(new Date(commit.time * 1000));
/** Every day with a commit, oldest first. */
export const workDays = (commits: Moment[]) => [...new Set(commits.map(dayOfCommit))].sort((a, b) => a - b);

/** The work of one local day. What goes on past midnight begins again on the next day. */
export function stretchesOf(commits: Moment[], day: number): Stretch[] {
  const stretches: Stretch[] = [];
  for (const commit of commits.filter(commit => dayOfCommit(commit) === day).sort((a, b) => a.time - b.time)) {
    const last = stretches.at(-1);
    if (last && commit.time - last.to <= PAUSE) { last.commits.push(commit); last.to = commit.time; }
    else stretches.push({ from: commit.time, to: commit.time, commits: [commit] });
  }
  return stretches;
}

/** Commits per local day; the last number is today. */
export function perDay(commits: Moment[], days: number, today = new Date()): number[] {
  const counts = Array<number>(days).fill(0);
  for (const commit of commits) {
    const column = days - 1 - (dayOf(today) - dayOfCommit(commit));
    if (column >= 0 && column < days) counts[column] += 1;
  }
  return counts;
}

/** The hour on the clock, with minutes as a fraction. */
export const hourOf = (seconds: number) => { const date = new Date(seconds * 1000); return date.getHours() + date.getMinutes() / 60; };
