import type { Origins, Row } from './types.ts';

export type Part = { kind: 'rows'; rows: Row[] } | { kind: 'gap'; start: number; rows: Row[] };

const isSame = (row: Row) => row.segments.every(segment => segment.kind === 'same');

/** Folds long unchanged stretches, keeping a few lines around each change. */
export function foldUnchanged(rows: Row[], context = 3): Part[] {
  const keep = new Uint8Array(rows.length);
  rows.forEach((row, index) => {
    if (isSame(row)) return;
    keep.fill(1, Math.max(0, index - context), Math.min(rows.length, index + context + 1));
  });
  const parts: Part[] = [];
  let start = 0;
  while (start < rows.length) {
    let end = start;
    while (end < rows.length && keep[end] === keep[start]) end += 1;
    const slice = rows.slice(start, end);
    // Folding one or two lines would not save any space.
    if (keep[start] || slice.length < 3) parts.push({ kind: 'rows', rows: slice });
    else parts.push({ kind: 'gap', start, rows: slice });
    start = end;
  }
  return parts;
}

export interface Pair { left: Row | null; right: Row | null }

/** Lines up both versions: removed and added lines of one change share rows, and the shorter side stays empty. */
export function sideBySide(rows: Row[]): Pair[] {
  const pairs: Pair[] = [];
  let removed: Row[] = [];
  let added: Row[] = [];
  const flush = () => {
    for (let n = 0; n < Math.max(removed.length, added.length); n += 1) pairs.push({ left: removed[n] ?? null, right: added[n] ?? null });
    removed = [];
    added = [];
  };
  for (const row of rows) {
    if (row.new === null) removed.push(row);
    else if (row.old === null) added.push(row);
    else { flush(); pairs.push({ left: row, right: row }); }
  }
  flush();
  return pairs;
}

/** A changed line without text says nothing about where it came from, so it goes with its neighbours. */
const isEmpty = (row: Row) => row.segments.every(segment => !segment.text.trim());
const isChanged = (row: Row | null): row is Row => !!row && !isSame(row);
/** The place in `steps`, or `null` if no commit can be named. */
const originOf = (row: Row, origins: Origins) => (row.new === null ? origins.removed[row.old! - 1] : origins.added[row.new - 1]) ?? null;

/** The commit behind the row at `at`, and how many other commits had a part in the same change (`change`: its rows). */
export function commitAt(rows: Row[], origins: Origins, at: number, change: number[]): { origin: number | null; others: number } {
  const full = change.filter(index => !isEmpty(rows[index]));
  const source = isEmpty(rows[at]) ? full.find(index => index > at) ?? full.at(-1) ?? at : at;
  const origin = originOf(rows[source], origins);
  const all = new Set(full.map(index => originOf(rows[index], origins)).filter(found => found !== null && found !== origin && origins.steps[found].commit));
  return { origin, others: all.size };
}

/** What to write above a row, for each side: a place in `steps`, `null` for "no commit", nothing if it says so already. */
export type Label = (number | null | undefined)[];

/** Says for each row (or pair of rows, side by side) where a new commit begins. */
export function commitLabels(rows: (Row | null)[][], origins: Origins): (Label | null)[] {
  let last: Label = [];
  return rows.map((sides, index) => {
    if (!sides.some(isChanged)) { last = []; return null; }
    const label = sides.map((row, side) => {
      if (!isChanged(row) || (isEmpty(row) && last[side] !== undefined)) return undefined;
      let source: Row = row;
      if (isEmpty(row)) {
        for (let next = index + 1; isChanged(rows[next]?.[side] ?? null); next += 1) {
          const below = rows[next][side]!;
          if (!isEmpty(below)) { source = below; break; }
        }
      }
      const origin = originOf(source, origins);
      if (origin === last[side]) return undefined;
      last[side] = origin;
      return origin;
    });
    return label.some(origin => origin !== undefined) ? label : null;
  });
}
