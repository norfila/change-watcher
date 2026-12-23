import test from 'node:test';
import assert from 'node:assert/strict';
import { matches } from './patterns.ts';
import { areaOf, groupIntoBlocks, heatMap } from './history.ts';
import { foldUnchanged, sideBySide } from './rows.ts';
import { forgetUnread, openedFile, receipt, seenAll, seenFile, settled } from './seen.ts';
import { newEntries, plain, shortSubject, storiesOf } from './news.ts';
import { foldersOf, treeRows } from './tree.ts';
import { groupOf } from './watched.ts';
import type { Change, Commit, Overview, Row, Seen } from './types.ts';

const commit = (id: string, time: number, ...paths: string[]): Commit => ({
  id, time, subject: id, author: '', helpers: [], merge: false, fileCount: paths.length,
  files: paths.map(path => ({ path, oldPath: null, status: 'modified' })),
});

test('patterns', () => {
  assert.ok(matches('Rules/', 'Rules/testing.md'));
  assert.ok(matches('Rules/', '.claude/rules/testing.md'));
  assert.ok(!matches('Rules/', 'MyRules/testing.md'));
  assert.ok(matches('AGENTS.md', 'AGENTS.md') && matches('AGENTS.md', 'a/b/AGENTS.md'));
  assert.ok(!matches('AGENTS.md', 'OLD-AGENTS.md') && !matches('AGENTS.md', 'AGENTSxmd'));
  assert.ok(matches('*.lock', 'a/Cargo.lock') && !matches('*.lock', 'a.lock/b'));
  assert.ok(matches('docs/a.md', 'docs/a.md') && !matches('docs/a.md', 'x/docs/a.md'));
  assert.ok(!matches('  ', 'a'));
});

test('commits in one area join until a pause, also when two agents alternate', () => {
  const h = 3600;
  const blocks = groupIntoBlocks([
    commit('a1', 10 * h, 'Projects/A/x.md'), commit('b1', 10 * h + 60, 'Projects/B/x.md'),
    commit('a2', 10 * h + 120, 'Projects/A/y.md', 'Projects/A/x.md'), commit('a3', 13 * h, 'Projects/A/x.md'),
  ]);
  assert.deepEqual(blocks.map(b => b.commits.map(c => c.id)), [['a3'], ['a2', 'a1'], ['b1']]);
  assert.deepEqual(blocks[1].files, ['Projects/A/y.md', 'Projects/A/x.md']);
  assert.equal(areaOf(['README.md']), '');
});

test('heat map counts commits per local day', () => {
  const today = new Date(2026, 11, 22, 9);
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime() / 1000;
  const commits = [commit('1', at(22, 0), 'a/x.md', 'a/y.md'), commit('2', at(21, 23), 'a/x.md'), commit('3', at(10, 1), 'a/x.md')];
  assert.deepEqual(heatMap(commits, 3, 'files', () => false, today), [
    { path: 'a/x.md', days: [0, 1, 1], total: 2 }, { path: 'a/y.md', days: [0, 0, 1], total: 1 },
  ]);
  assert.deepEqual(heatMap(commits, 3, 'folders', () => false, today), [{ path: 'a', days: [0, 1, 1], total: 2 }]);
  assert.deepEqual(heatMap(commits, 3, 'files', path => path.endsWith('x.md'), today).map(r => r.path), ['a/y.md']);
});

test('unchanged lines fold and nothing gets lost', () => {
  const row = (n: number, kind: 'same' | 'added'): Row => ({ old: n, new: n, segments: [{ kind, text: `${n}` }] });
  const rows = Array.from({ length: 40 }, (_, n) => row(n, n === 20 ? 'added' : 'same'));
  const parts = foldUnchanged(rows);
  assert.deepEqual(parts.map(p => [p.kind, p.rows.length]), [['gap', 17], ['rows', 7], ['gap', 16]]);
  assert.deepEqual(parts.flatMap(p => p.rows), rows);
});

test('marking as seen keeps what was ticked off and remembers uncommitted files', () => {
  const change = (path: string, uncommitted: boolean): Change => ({ path, uncommitted, fingerprint: `new ${path}`, oldPath: null, status: 'modified', commits: 1, base: 'old', undone: false });
  const overview: Overview = { branch: 'main', head: 'head', base: 'old', startLost: false, commits: 1, uncommitted: 2, changes: [change('open.md', true), change('done.md', false)], seenOpen: ['ticked.md'] };
  const mark = (fingerprint: string) => ({ fingerprint, commit: 'old', uncommitted: false });
  const seen = { at: null, commit: null, files: { 'ticked.md': mark('t'), 'committed.md': mark('c'), 'done.md': mark('earlier') }, opened: {}, unread: {} };
  assert.deepEqual(seenAll(seen, overview, 5, () => false), { at: 5, commit: 'head', files: { 'ticked.md': { fingerprint: 't', commit: 'head', uncommitted: true }, 'open.md': { fingerprint: 'new open.md', commit: 'head', uncommitted: true } }, opened: {}, unread: {} });
  assert.deepEqual(seenFile(seen, overview, overview.changes[1]).files['done.md'], { fingerprint: 'new done.md', commit: 'head', uncommitted: false });
  assert.deepEqual(Object.keys(seenFile(seen, overview, { ...overview.changes[1], oldPath: 'ticked.md' }).files), ['committed.md', 'done.md']);
});

test('side by side puts both versions of a change next to each other', () => {
  const row = (old: number | null, now: number | null): Row => ({ old, new: now, segments: [] });
  const rows = [row(1, 1), row(2, null), row(3, null), row(null, 2), row(4, 3), row(null, 4)];
  const pairs = sideBySide(rows);
  assert.deepEqual(pairs.map(p => [p.left?.old ?? null, p.right?.new ?? null]), [[1, 1], [2, 2], [3, null], [4, 3], [null, 4]]);
  assert.deepEqual(pairs.flatMap(p => p.left ?? []).map(r => r.old), [1, 2, 3, 4]);
});

test('a rule that is moved away stays watched until the move is seen', () => {
  const patterns = { watched: ['Rules/'], routine: ['_trash/'] };
  const group = (path: string, oldPath: string | null, starred: string[] = []) => groupOf({ path, oldPath, status: oldPath ? 'renamed' : 'modified' }, { starred }, patterns);
  assert.equal(group('_trash/Rules/a.md', 'Rules/a.md'), 'watched');
  assert.equal(group('_trash/b.md', 'b.md', ['b.md']), 'watched');
  assert.equal(group('_trash/b.md', 'b.md'), 'routine');
  assert.equal(group('_trash/Rules/a.md', null), 'routine');
});

const fresh: Seen = { at: 1, commit: 'old', files: {}, opened: {}, unread: {} };
const changed = (path: string, more: Partial<Change> = {}): Change => ({ path, oldPath: null, status: 'modified', uncommitted: false, commits: 1, base: 'old', fingerprint: `1 ${path}`, undone: false, ...more });
const overviewOf = (...changes: Change[]): Overview => ({ branch: 'main', head: 'head', base: 'old', startLost: false, commits: 1, uncommitted: 0, changes, seenOpen: [] });
const isRule = (change: Change) => change.path.startsWith('Rules/');

test('marking all says honestly what was opened and keeps skipped rules', () => {
  const [read, skipped, other] = [changed('Rules/read.md'), changed('Rules/skipped.md'), changed('other.md')];
  const overview = overviewOf(read, skipped, other);
  let seen = openedFile(fresh, read.path, read);
  assert.deepEqual(receipt(seen, overview, isRule), { files: 3, opened: 1, unread: 1 });
  assert.equal(receipt(seen, overviewOf({ ...read, fingerprint: '2' }), isRule).opened, 0, 'changed again since it was opened');

  seen = seenAll(seen, overview, 5, isRule);
  assert.deepEqual([seen.opened, seen.unread], [{}, { 'Rules/skipped.md': { base: 'old', oldPath: null, at: 5, opened: false } }]);
  // Skipped a second time: still compared with the version from before the first time.
  seen = seenAll(seen, overviewOf(changed('Rules/skipped.md', { base: 'head' })), 6, isRule);
  assert.deepEqual(seen.unread['Rules/skipped.md'], { base: 'old', oldPath: null, at: 5, opened: false });
  // Opened: it leaves the list with the next "Mark all as seen", or when it is ticked off.
  const opened = openedFile(seen, 'Rules/skipped.md', undefined);
  assert.deepEqual(seenAll(opened, overviewOf(), 7, isRule).unread, {});
  assert.deepEqual(forgetUnread(seen, 'Rules/skipped.md').unread, {});
  assert.deepEqual(seenFile(seen, overviewOf(skipped), skipped).unread, {});
});

test('a ticked file is gone before the project has been read again', () => {
  const [open, done] = [changed('open.md', { uncommitted: true }), changed('done.md')];
  const overview = overviewOf(open, done);
  const seen = seenFile(fresh, overview, open);
  const now = settled(overview, 1, seen);
  assert.deepEqual([now.changes.map(c => c.path), now.seenOpen], [['done.md'], ['open.md']]);
  assert.equal(seenAll(seen, now, 5, isRule).files['open.md'].fingerprint, open.fingerprint, 'ticked uncommitted work is not forgotten');
  assert.deepEqual(settled(overview, 1, seenAll(seen, now, 5, isRule)).changes, []);
  assert.equal(settled(overview, 1, fresh), overview);
});

test('news: one story a day, by area on a busy day, and gone when all of it was ticked off', () => {
  const at = (day: number, hour: number) => new Date(2026, 11, day, hour).getTime() / 1000;
  const calm = [commit('3', at(22, 20), 'src/a.ts'), commit('2', at(22, 8), 'docs/x.md'), commit('1', at(21, 9), 'src/a.ts')];
  const list = storiesOf('p', calm, fresh, overviewOf(changed('src/a.ts'), changed('docs/x.md')));
  assert.deepEqual(list.map(s => [s.area, s.commits.map(c => c.id), s.files.length]), [[null, ['3', '2'], 2], [null, ['1'], 1]]);

  const busy = Array.from({ length: 14 }, (_, n) => commit(`${n}`, at(22, 1) + n * 60, n < 4 ? 'Projects/A/x.md' : 'Projects/B/y.md'));
  assert.deepEqual(storiesOf('p', busy, fresh, overviewOf()).map(s => [s.area, s.commits.length]), [['Projects/B', 10], ['Projects/A', 4]]);

  const ticked: Seen = { ...fresh, files: { 'docs/x.md': { fingerprint: 'f', commit: 'head', uncommitted: false } } };
  assert.deepEqual(storiesOf('p', calm, ticked, overviewOf(changed('src/a.ts'))).flatMap(s => s.commits.map(c => c.id)), ['3', '1']);
  assert.equal(storiesOf('p', calm, ticked, overviewOf(changed('src/a.ts'), changed('docs/x.md'))).flatMap(s => s.commits).length, 3, 'changed again after it was ticked');
});

test('news: new text of a report by heading', () => {
  let n = 0;
  const line = (kind: 'same' | 'added', text: string): Row => { n += 1; return { old: kind === 'same' ? n : null, new: n, segments: [{ kind, text }] }; };
  const rows: Row[] = [
    line('same', '# Handover'), line('added', '```'), line('added', '## Not a heading'), line('added', '```'),
    line('same', '## State'), line('same', 'old text'), line('added', '- **New** in [the app](https://x.y) `a.b`'), line('added', '| --- | --- |'),
    { old: 90, new: 91, segments: [{ kind: 'same', text: `${'word '.repeat(40)}was ` }, { kind: 'removed', text: 'never' }, { kind: 'added', text: 'always' }, { kind: 'same', text: ` done${' word'.repeat(40)}` }] },
    { old: 91, new: 92, segments: [{ kind: 'same', text: 'only ' }, { kind: 'removed', text: 'less' }] },
    { old: 92, new: null, segments: [{ kind: 'removed', text: 'gone' }] },
    line('added', '## 2026-12-21 Older'), line('added', 'a'), line('added', '## 2026-12-22 Newer'), line('added', 'b'), line('added', '## Empty'),
  ];
  const entries = newEntries(rows);
  assert.deepEqual(entries.map(e => e.heading), ['2026-12-22 Newer', '2026-12-21 Older', 'State']);
  assert.equal(entries[2].text[0], 'New in the app a.b');
  assert.match(entries[2].text[1], /^… (word )+was always done( word)+ …$/);
  assert.equal(entries[2].text.length, 2);
  assert.equal(plain('1. **a** __b__'), 'a b');
});

test('files stand in their folders, and a folder with only one folder shares its row', () => {
  const files = ['b.md', 'Skills/git/SKILL.md', 'Skills/git/refs/x.md', 'Rules/z.md', 'Rules/a.md', 'app/src/main/A.kt'].map(path => ({ path }));
  const show = (open: (path: string) => boolean) => treeRows(files, open).map(row => `${' '.repeat(row.depth)}${row.kind === 'file' ? row.file.path.split('/').at(-1) : `${row.label} ${row.files}`}`);
  assert.deepEqual(show(() => true), ['app/src/main 1', ' A.kt', 'Rules 2', ' a.md', ' z.md', 'Skills/git 2', ' refs 1', '  x.md', ' SKILL.md', 'b.md']);
  assert.deepEqual(show(path => path === 'Skills/git'), ['app/src/main 1', 'Rules 2', 'Skills/git 2', ' refs 1', ' SKILL.md', 'b.md']);
  assert.deepEqual([foldersOf('a/b/c.md'), foldersOf('c.md')], [['a', 'a/b'], []]);
});

test('a title does not repeat the name in the heading', () => {
  assert.equal(shortSubject('Paper-Boat: device runs', 'Projects/Paper-Boat'), 'device runs');
  assert.equal(shortSubject('paper-boat: device runs', 'Paper-Boat'), 'device runs');
  assert.equal(shortSubject('Paper-Boat: device runs', 'Projects/Other'), 'Paper-Boat: device runs');
  assert.equal(shortSubject('fix: a', ''), 'fix: a');
  assert.equal(shortSubject('Other: ', 'Other'), 'Other: ');
});
