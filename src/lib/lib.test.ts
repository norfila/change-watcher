import test from 'node:test';
import assert from 'node:assert/strict';
import { matches } from './patterns.ts';
import { areaOf, groupIntoBlocks, heatMap } from './history.ts';
import { foldUnchanged, sideBySide } from './rows.ts';
import { seenAll, seenFile } from './seen.ts';
import { groupOf } from './watched.ts';
import type { Change, Commit, Overview, Row } from './types.ts';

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
  const seen = { at: null, commit: null, files: { 'ticked.md': mark('t'), 'committed.md': mark('c'), 'done.md': mark('earlier') } };
  assert.deepEqual(seenAll(seen, overview, 5), { at: 5, commit: 'head', files: { 'ticked.md': { fingerprint: 't', commit: 'head', uncommitted: true }, 'open.md': { fingerprint: 'new open.md', commit: 'head', uncommitted: true } } });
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
