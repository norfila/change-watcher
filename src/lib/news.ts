import { areaOf, dayOf } from './history.ts';
import type { Commit, Overview, Row, Seen, Segment } from './types.ts';

/** What was done in one project on one day; on a busy day, in one area of it. */
export interface Story {
  key: string;
  /** `null`: the whole project. */
  area: string | null;
  day: number;
  from: number;
  to: number;
  /** Newest first. */
  commits: Commit[];
  files: string[];
  helpers: string[];
}

/** With more commits than this, a day is split by area. */
const BUSY_DAY = 12;

/** Everything a commit touched was ticked off, and nothing has changed since then. */
const isDone = (commit: Commit, seen: Seen, open: Set<string>) =>
  commit.files.length > 0 && commit.files.every(({ path }) => path in seen.files && !open.has(path));

/** Newest first. Merges only join changes that are listed with their own commits. */
export function storiesOf(projectId: string, commits: Commit[], seen: Seen, overview: Overview): Story[] {
  const open = new Set(overview.changes.map(change => change.path));
  const days = Map.groupBy(commits.filter(commit => !commit.merge && !isDone(commit, seen, open)), commit => dayOf(new Date(commit.time * 1000)));
  return [...days].flatMap(([day, list]) =>
    [...Map.groupBy(list, commit => list.length > BUSY_DAY ? areaOf(commit.files.map(file => file.path)) : null)].map(([area, part]) => {
      const sorted = part.toSorted((a, b) => b.time - a.time);
      return {
        key: `${projectId} ${day} ${area}`, area, day, from: sorted.at(-1)!.time, to: sorted[0].time, commits: sorted,
        files: [...new Set(sorted.flatMap(commit => commit.files.map(file => file.path)))], helpers: [...new Set(sorted.flatMap(commit => commit.helpers))],
      };
    })).sort((a, b) => b.to - a.to);
}

/** Agents often begin with the name of the project the commit is about. Where the heading says that already, it only hides what differs. */
export function shortSubject(subject: string, area: string | null): string {
  const about = area?.slice(area.lastIndexOf('/') + 1);
  const start = about ? `${about}: `.toLowerCase() : '';
  return start && subject.toLowerCase().startsWith(start) && subject.length > start.length ? subject.slice(start.length) : subject;
}

/** A piece of new text in a report, under the heading it stands below. */
export interface Entry { heading: string; text: string[] }

/** Markdown without its signs, for reading only. */
export const plain = (text: string) => text
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/(\*\*|__|`)/g, '').replace(/^\s*(?:[-*+]|>|\d+\.)\s+/, '').trim();

const AROUND = 60;

/** The new version of a line; of an edited line only the part with new words. */
function newText(segments: Segment[]): string {
  const now = segments.filter(segment => segment.kind !== 'removed');
  const full = now.map(segment => segment.text).join('');
  if (now.every(segment => segment.kind === 'added')) return full;
  let at = 0, first = -1, last = 0;
  for (const { kind, text } of now) {
    if (kind === 'added' && text.trim()) { if (first < 0) first = at; last = at + text.length; }
    at += text.length;
  }
  if (first < 0) return '';
  // Cut between words.
  const from = first > AROUND ? full.lastIndexOf(' ', first - AROUND) + 1 : 0;
  const end = full.indexOf(' ', last + AROUND);
  const to = end < 0 ? full.length : end;
  return `${from > 0 ? '… ' : ''}${plain(full.slice(from, to))}${to < full.length ? ' …' : ''}`;
}

/** New text of a report by heading. Entries with a date come first, newest first; the rest from the bottom up, because notes are usually added at the end. */
export function newEntries(rows: Row[]): Entry[] {
  const entries: (Entry & { at: number })[] = [];
  let heading = '', current: (Entry & { at: number }) | null = null, fenced = false;
  for (const { new: line, segments } of rows) {
    if (line === null) continue;
    const full = segments.filter(segment => segment.kind !== 'removed').map(segment => segment.text).join('').trimEnd();
    if (/^\s*(```|~~~)/.test(full)) { fenced = !fenced; continue; }
    if (fenced) continue;
    const title = /^#{1,6}\s+(.*)/.exec(full);
    if (title) { heading = plain(title[1]); current = null; continue; }
    if (segments.every(segment => segment.kind === 'same')) continue;
    const text = plain(newText(segments));
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    if (!current) entries.push(current = { heading, text: [], at: entries.length });
    current.text.push(text);
  }
  const date = (entry: Entry) => /\d{4}-\d{2}-\d{2}/.exec(entry.heading)?.[0] ?? '';
  return entries.sort((a, b) => date(b).localeCompare(date(a)) || b.at - a.at).map(({ heading, text }) => ({ heading, text }));
}
