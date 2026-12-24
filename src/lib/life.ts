import type { LineCount, Version } from './types.ts';

/** One change of a file. `commit` is `null` for work that is not committed yet, `counts` if there is no text to compare. */
export interface Moment { commit: string | null; time: number; subject: string; counts: LineCount | null }
/** Heights from 0 to 1, each within its half; `cut`: the bar is longer than the space for it. */
export interface Bar extends Moment { up: number; down: number; cut: boolean }

/** The smaller half keeps this much of the height. */
const LEAST = 0.25;

/** The oldest first. `open` is what is not committed yet. */
export function lifeOf(versions: Version[], counts: Record<string, LineCount>, open: LineCount | null): Moment[] {
  const moments = versions.map(({ commit, time, subject }): Moment => ({ commit, time, subject, counts: counts[commit] ?? null })).reverse();
  return open ? [...moments, { commit: null, time: 0, subject: '', counts: open }] : moments;
}

/** All bars have the same scale, up and down. `whole`: the first one made the file. It is often far larger than all that follows, so it may be cut. */
export function drawLife(moments: Moment[], whole: boolean): { bars: Bar[]; top: number } {
  const most = (list: Moment[], side: 'added' | 'removed') => Math.max(0, ...list.map(({ counts }) => counts?.[side] ?? 0));
  const later = whole ? moments.slice(1) : moments;
  const scaled = most(later, 'added') + most(later, 'removed') > 0 ? later : moments;
  const all = most(scaled, 'added') + most(scaled, 'removed') || 1;
  const added = most(scaled, 'added') / all, removed = most(scaled, 'removed') / all;
  // Without any removed lines there is nothing below the line.
  const top = removed === 0 ? 1 : Math.min(1 - LEAST, Math.max(LEAST, added));
  // Lines for one unit of the height, so that both halves have the same scale and nothing but the first bar is cut.
  const lines = Math.max(added / top, top < 1 ? removed / (1 - top) : 0) * all;
  const bars = moments.map((moment): Bar => {
    const up = (moment.counts?.added ?? 0) / (lines * top), down = top < 1 ? (moment.counts?.removed ?? 0) / (lines * (1 - top)) : 0;
    return { ...moment, up: Math.min(1, up), down: Math.min(1, down), cut: up > 1.001 };
  });
  return { bars, top };
}
