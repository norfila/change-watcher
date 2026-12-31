import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnswers } from './answers.ts';
import { drawLife, lifeOf } from './life.ts';
import { matches } from './patterns.ts';
import { perDay, stretchesOf, workDays } from './day.ts';
import { areaOf, dayOf, groupIntoBlocks } from './history.ts';
import { backAndForth, joinSmall, placeTiles, tilesOf } from './map.ts';
import { moveTo } from './order.ts';
import { commitAt, commitLabels, foldUnchanged, sideBySide } from './rows.ts';
import { canMarkAll, forgetUnread, openedFile, receipt, seenAll, seenFile, settled } from './seen.ts';
import { newEntries, plain, shortSubject, storiesOf } from './news.ts';
import { drawGraph } from './graph.ts';
import { foldersOf, treeRows } from './tree.ts';
import { groupOf, isStarred, moveStars, starMoves, toggleStar } from './watched.ts';
import type { Change, Commit, FileChurn, LineCount, Overview, Row, Seen } from './types.ts';

const commit = (id: string, time: number, ...paths: string[]): Commit => ({
  id, time, subject: id, author: '', helpers: [], merge: false, fileCount: paths.length,
  files: paths.map(path => ({ path, oldPath: null, status: 'modified' })),
});

test('moving an entry of a list', () => {
  const list = ['a', 'b', 'c', 'd'].map(id => ({ id })), after = (id: string, to: number) => moveTo(list, id, to).map(entry => entry.id).join('');
  assert.deepEqual([after('d', 0), after('a', 4), after('a', 2), after('c', 1)], ['dabc', 'bcda', 'bacd', 'acbd']);
  assert.ok([['b', 1], ['b', 2], ['gone', 0]].every(([id, to]) => moveTo(list, id as string, to as number) === list), 'nothing to do');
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

test('unchanged lines fold and nothing gets lost', () => {
  const row = (n: number, kind: 'same' | 'added'): Row => ({ old: n, new: n, segments: [{ kind, text: `${n}` }] });
  const rows = Array.from({ length: 40 }, (_, n) => row(n, n === 20 ? 'added' : 'same'));
  const parts = foldUnchanged(rows);
  assert.deepEqual(parts.map(p => [p.kind, p.rows.length]), [['gap', 17], ['rows', 7], ['gap', 16]]);
  assert.deepEqual(parts.flatMap(p => p.rows), rows);
});

test('marking as seen keeps what was ticked off and remembers uncommitted files', () => {
  const change = (path: string, uncommitted: boolean): Change => ({ path, uncommitted, fingerprint: `new ${path}`, oldPath: null, status: 'modified', commits: 1, base: 'old', undone: false, brief: false });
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

test('a commit is named where its lines begin', () => {
  const row = (old: number | null, now: number | null, text = 'x'): Row => ({ old, new: now, segments: [{ kind: old && now ? 'same' : old ? 'removed' : 'added', text }] });
  const steps = ['a', 'b', 'c', 'd', 'e', null].map(commit => ({ commit, time: 0, subject: '', author: '' }));
  const origins = { steps, removed: [null, 0, 1], added: [null, 1, 5, 1, 2, null, null, 2] };
  const rows = [row(1, 1), row(2, null), row(3, null), row(null, 2), row(null, 3, ''), row(null, 4), row(null, 5), row(null, 6), row(4, 7), row(null, 8)];
  assert.deepEqual(commitLabels(rows.map(r => [r]), origins), [null, [0], [1], null, null, null, [2], [null], null, [2]]);
  const pairs = sideBySide(rows).map(p => [p.left, p.right]);
  assert.deepEqual(commitLabels(pairs, origins), [null, [0, 1], [1, undefined], null, [undefined, 2], [undefined, null], null, [undefined, 2]]);
  assert.deepEqual(commitAt(rows, origins, 1, [1, 2, 3, 4, 5, 6, 7]), { origin: 0, others: 2 });
  assert.deepEqual(commitAt(rows, origins, 4, [1, 2, 3, 4, 5, 6, 7]), { origin: 1, others: 2 });
  assert.deepEqual(commitAt(rows, origins, 9, [9]), { origin: 2, others: 0 });
  // Uncommitted work is no further commit.
  assert.deepEqual(commitAt(rows, { ...origins, removed: [null, 0, 5], added: origins.added.map(() => 5) }, 1, [1, 2, 3]), { origin: 0, others: 0 });
  // A blank line at the top goes with the text below it.
  assert.deepEqual(commitLabels([[row(null, 6, '')], [row(null, 5)]], origins), [[2], null]);
});

test('the graph splits at a branch and joins at a merge', () => {
  const node = (id: string, ...parents: string[]) => ({ id, parents });
  const short = (nodes: ReturnType<typeof node>[], open?: string) => {
    const { rows, columns } = drawGraph(nodes, open);
    return [columns, ...rows.map(row => `${row.column}: ${row.pieces.map(p => `${p.part[0]}${p.from}${p.to}${p.open ? '!' : ''}`).join(' ')}`)];
  };
  assert.deepEqual(short([node('b', 'a'), node('a')]), [1, '0: b00', '0: t00']);
  assert.deepEqual(short([node('merge', 'main', 'side'), node('side', 'first'), node('main', 'first'), node('first')]),
    [2, '0: b00 b01', '1: f00 t11 b11', '0: t00 f11 b00', '0: t00 t10']);
  // A second branch takes the free column; two merges of one commit share its line.
  assert.deepEqual(short([node('m2', 'm1', 's'), node('m1', 'a', 's'), node('s', 'a'), node('x', 'a'), node('a')]),
    [3, '0: b00 b01', '0: t00 f11 b00 b01', '1: f00 t11 b11', '2: f00 f11 b22', '0: t00 t10 t20']);
  // Uncommitted work hangs on the commit of the folder, also when that is not the newest.
  assert.deepEqual(short([node('open', 'old'), node('new', 'old'), node('old')], 'open'), [2, '0: b00!', '1: f00! b11', '0: t00! t10']);
  const colors = drawGraph([node('merge', 'main', 'side'), node('side', 'first'), node('main', 'first'), node('first')]).rows.map(row => row.color);
  assert.deepEqual(colors, [0, 1, 0, 0]);
});

test('a rule that is moved away stays watched until the move is seen', () => {
  const patterns = { watched: ['Rules/'], routine: ['_trash/'] };
  const group = (path: string, oldPath: string | null, starred: string[] = []) => groupOf({ path, oldPath, status: oldPath ? 'renamed' : 'modified', brief: false }, { starred }, patterns);
  assert.equal(group('_trash/Rules/a.md', 'Rules/a.md'), 'watched');
  assert.equal(group('_trash/b.md', 'b.md', ['b.md']), 'watched');
  assert.equal(group('_trash/b.md', 'b.md'), 'routine');
  assert.equal(group('_trash/Rules/a.md', null), 'routine');
  const gone = (path: string, brief: boolean) => groupOf({ path, oldPath: null, status: 'deleted', brief }, { starred: [] }, patterns);
  assert.deepEqual([gone('_trash/b.md', false), gone('_trash/b.md', true), gone('b.md', true)], ['deleted', 'routine', 'deleted']);
});

test('a star moves along with its file, and back', () => {
  const moved = { path: 'new/a.md', oldPath: 'old/a.md' }, other = { path: 'b.md', oldPath: null };
  const starred = ['x.md', 'old/a.md'];
  assert.ok(isStarred(moved, starred) && !isStarred(other, starred));
  const moves = starMoves([other, moved, { path: 'c.md', oldPath: 'd.md' }], starred);
  assert.deepEqual(moves, [{ from: 'old/a.md', to: 'new/a.md' }]);
  assert.deepEqual(moveStars(starred, moves), ['x.md', 'new/a.md']);
  assert.deepEqual(moveStars(['x.md', 'new/a.md'], moves.map(({ from, to }) => ({ from: to, to: from }))), starred);
  assert.deepEqual(starMoves([moved], [...starred, 'new/a.md']), [], 'it has a star of its own already');
  // Two files that changed places.
  const swap = starMoves([{ path: 'a', oldPath: 'b' }, { path: 'b', oldPath: 'a' }], ['a']);
  assert.deepEqual(moveStars(['a'], swap), ['b']);
  assert.deepEqual([toggleStar(moved, starred), toggleStar(other, starred)], [['x.md'], ['x.md', 'old/a.md', 'b.md']]);
});

const fresh: Seen = { at: 1, commit: 'old', files: {}, opened: {}, unread: {} };
const changed = (path: string, more: Partial<Change> = {}): Change => ({ path, oldPath: null, status: 'modified', uncommitted: false, commits: 1, base: 'old', fingerprint: `1 ${path}`, undone: false, brief: false, ...more });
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

test('marking all is possible exactly as long as something is new', () => {
  const nothing = { ...overviewOf(), commits: 0 };
  assert.equal(canMarkAll(nothing), false);
  assert.equal(canMarkAll({ ...nothing, uncommitted: 3, seenOpen: ['open.md'] }), false, 'uncommitted, but marked already');
  assert.equal(canMarkAll({ ...nothing, changes: [changed('a.md')] }), true);
  assert.equal(canMarkAll({ ...nothing, commits: 2 }), true, 'two commits that cancel each other out');
  assert.equal(canMarkAll({ ...nothing, startLost: true }), true, 'a new starting point is needed');
  const overview = overviewOf(changed('a.md', { uncommitted: true }));
  assert.equal(canMarkAll(settled(overview, 1, seenAll(fresh, overview, 5, isRule))), false);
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

test('the day splits at a longer pause and at midnight, on local days', () => {
  const at = (day: number, hour: number, minute = 0) => new Date(2026, 2, day, hour, minute).getTime() / 1000;
  const work = [commit('late', at(11, 0, 20), 'a'), commit('d', at(10, 23, 50), 'a'), commit('c', at(10, 11, 1), 'a'), commit('b', at(10, 10), 'a'), commit('a', at(10, 9), 'a')];
  const day = dayOf(new Date(2026, 2, 10));
  assert.deepEqual(stretchesOf(work, day).map(s => s.commits.map(c => c.id)), [['a', 'b'], ['c'], ['d']]);
  assert.deepEqual(stretchesOf(work, day + 1).map(s => s.commits.map(c => c.id)), [['late']]);
  assert.deepEqual(workDays(work), [day, day + 1]);
  assert.deepEqual(perDay(work, 3, new Date(2026, 2, 12, 8)), [4, 1, 0]);
  assert.deepEqual(perDay(work, 1, new Date(2026, 2, 12, 8)), [0]);
});

const churned = (path: string, lines: number, more: Partial<FileChurn> = {}) =>
  ({ path, base: null, oldPath: null, gone: false, commits: 1, added: lines, removed: 0, bulk: 0, again: 0, againCommits: 0, ...more });
const sized = (path: string, lines: number) => ({ file: churned(path, lines), lines });

test('the map splits a large folder and names tiles so that they differ', () => {
  const files = [sized('app/src/main/ui/A.kt', 60), sized('app/src/main/ui/B.kt', 30), sized('app/src/test/ui/C.kt', 5), sized('app/src/test/ui/D.kt', 3), sized('README.md', 2), sized('none.md', 0)];
  const tiles = tilesOf(files, '');
  assert.deepEqual(tiles.map(tile => [tile.kind, tile.label, tile.lines]), [['file', 'A.kt', 60], ['file', 'B.kt', 30], ['folder', 'test/ui', 8], ['file', 'README.md', 2]]);
  assert.deepEqual(tilesOf(files, 'app/src/test').map(tile => tile.path), ['app/src/test/ui/C.kt', 'app/src/test/ui/D.kt']);
  const many = (folder: string, count: number) => Array.from({ length: count }, (_, n) => sized(`${folder}/f${n}.kt`, 10));
  assert.deepEqual(tilesOf([...many('app/main/x/ui', 50), ...many('app/test/x/ui', 45)], '').map(tile => tile.label), ['main/…/ui', 'test/…/ui']);
  const same = tilesOf([...many('app/main/ui', 45), ...many('app/main/data', 6), ...many('app/test/ui', 45), ...many('app/test/data', 6)], '').filter(tile => tile.kind === 'folder');
  assert.deepEqual(same.map(tile => tile.label), ['main/ui', 'test/ui', 'main/data', 'test/data']);
  const full = tilesOf(many('a', 300), '');
  assert.equal(full.length, 60);
  assert.deepEqual([full.at(-1)!.kind, full.at(-1)!.files.length], ['rest', 241]);
  assert.deepEqual(tilesOf([], ''), []);
});

test('tiles too small for a name become one, and no file gets lost', () => {
  const tiles = tilesOf([...Array.from({ length: 6 }, (_, n) => sized(`big${n}.kt`, 1000)), ...Array.from({ length: 30 }, (_, n) => sized(`small${n}.kt`, 5))], '');
  const joined = joinSmall(tiles);
  assert.deepEqual([joined.length, joined.at(-1)!.kind, joined.at(-1)!.files.length], [13, 'rest', 24]);
  assert.equal(joined.reduce((sum, tile) => sum + tile.lines, 0), tiles.reduce((sum, tile) => sum + tile.lines, 0));
  const few = tilesOf([sized('a.kt', 10), sized('b.kt', 1)], '');
  assert.equal(joinSmall(few), few);
});

test('tiles fill the map without a gap or an overlap, by size', () => {
  const sizes = [600, 300, 80, 15, 4, 1];
  const places = placeTiles(sizes, 500, 200);
  places.forEach(({ left, top, width, height }, n) => {
    assert.ok(Math.abs(width * height - sizes[n] * 100) < 1e-6);
    assert.ok(left >= -1e-9 && top >= -1e-9 && left + width <= 500 + 1e-6 && top + height <= 200 + 1e-6);
    for (const other of places.slice(n + 1)) assert.ok(left + width <= other.left + 1e-6 || other.left + other.width <= left + 1e-6 || top + height <= other.top + 1e-6 || other.top + other.height <= top + 1e-6);
  });
});

test('back and forth needs three commits and ten lines', () => {
  const files = [churned('once', 500, { again: 500, againCommits: 1 }), churned('small', 9, { again: 9, againCommits: 5 }), churned('b', 50, { again: 20, againCommits: 3 }), churned('a', 50, { again: 40, againCommits: 4 }), churned('gone', 50, { again: 40, againCommits: 4, gone: true })];
  assert.deepEqual(backAndForth(files).map(file => file.path), ['a', 'b']);
});

const changes = (...counts: (LineCount | null)[]) => counts.map((counts, n) => ({ commit: `${n}`, time: n, subject: '', counts }));
const lines = (added: number, removed: number) => ({ added, removed });

test('the life of a file starts with the oldest and ends with open work', () => {
  const version = (commit: string) => ({ commit, path: 'a', time: 1, subject: commit, deleted: false });
  const life = lifeOf([version('new'), version('old')], { old: lines(3, 0) }, lines(1, 1));
  assert.deepEqual(life.map(({ commit, counts }) => [commit, counts?.added ?? null]), [['old', 3], ['new', null], [null, 1]]);
  assert.equal(lifeOf([version('new')], {}, null).length, 1);
});

test('the bars of a file have one scale, and only the first may be cut', () => {
  const { bars, top } = drawLife(changes(lines(900, 0), lines(30, 10), lines(0, 60), null), true);
  const long = (bar: { up: number; down: number }) => [bar.up * top, bar.down * (1 - top)];
  const unit = long(bars[1])[0] / 30;
  assert.ok(Math.abs(long(bars[1])[1] / 10 - unit) < 1e-9 && Math.abs(long(bars[2])[1] / 60 - unit) < 1e-9);
  assert.deepEqual(bars.map(bar => bar.cut), [true, false, false, false]);
  assert.ok(bars.every(bar => bar.up <= 1 && bar.down <= 1) && bars[3].up === 0);
  assert.ok(drawLife(changes(lines(900, 0), lines(30, 10)), false).bars.every(bar => !bar.cut));
  // One side only, very uneven sides, and a file that only moved since.
  assert.equal(drawLife(changes(lines(5, 0), lines(2, 0)), true).top, 1);
  const uneven = drawLife(changes(lines(900, 0), lines(1, 240)), true);
  assert.ok(uneven.top >= 0.25 && uneven.bars[1].down === 1);
  assert.deepEqual(drawLife(changes(lines(5, 0), lines(0, 0)), true).bars.map(bar => [bar.up, bar.cut]), [[1, false], [0, false]]);
});

test('answers are kept, asked for once, and never replaced by an older one', async () => {
  const answers = createAnswers(2);
  let asked = 0;
  const slow = Promise.withResolvers<string>();
  const first = answers.load('map', 'a', () => { asked += 1; return slow.promise; });
  assert.equal(answers.load('map', 'a', async () => { asked += 1; return 'twice'; }), first);
  await answers.load('map', 'b', async () => 'new');
  slow.resolve('old');
  await first;
  assert.deepEqual([asked, answers.get('map')], [1, { key: 'b', data: 'new' }]);
  await assert.rejects(answers.load('map', 'c', async () => { throw new Error('gone'); }));
  assert.equal(answers.get('map')?.key, 'b');
  await answers.load('x', '', async () => 1);
  await answers.load('y', '', async () => 2);
  assert.deepEqual([answers.get('map'), answers.get('x')?.data, answers.get('y')?.data], [undefined, 1, 2]);
});
