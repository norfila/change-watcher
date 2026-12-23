import type { Row } from './types.ts';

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
