import { Fragment, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { GitCommitHorizontal, UnfoldVertical } from 'lucide-react';
import { Button } from '../components/Controls.tsx';
import { dateTime } from '../lib/format.ts';
import { commitLabels, foldUnchanged, sideBySide } from '../lib/rows.ts';
import type { Label } from '../lib/rows.ts';
import type { Origins, Row, Segment, Step as Commit } from '../lib/types.ts';
import './compare.css';

const ROWS_AT_ONCE = 1500;

/** With `titles` the two versions stand side by side, otherwise both are in one text. */
export function Rows({ rows, prose, titles, origins, onCommit }: { rows: Row[]; prose: boolean; titles: [string, string] | null; origins: Origins | null; onCommit?: (commit: Commit) => void }) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState<Set<number>>(new Set());
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  // Marking text should pick one version, not both columns at once.
  const [marking, setMarking] = useState<'left' | 'right'>('right');
  const places = useMemo(() => new Map(rows.map((row, index) => [row, index])), [rows]);
  const parts = useMemo(() => foldUnchanged(rows), [rows]);
  useEffect(() => { setOpened(new Set()); setLimit(ROWS_AT_ONCE); }, [rows]);
  let left = limit;
  let hidden = 0;
  return <div className={`rows ${prose ? 'is-prose' : ''}`} data-marking={titles ? marking : undefined}>
    {titles && <div className="pair is-titles">{titles.map((title, n) => <span key={n} title={title}>{title}</span>)}</div>}
    {parts.map((part, index) => {
      if (part.kind === 'gap' && !opened.has(part.start)) return left > 0 && <button key={index} type="button" className="gap" onClick={() => setOpened(new Set(opened).add(part.start))}>
        <UnfoldVertical size={13} aria-hidden="true" />{t('compare.gap', { count: part.rows.length })}
      </button>;
      const shown = part.rows.slice(0, Math.max(0, left));
      left -= shown.length;
      hidden += part.rows.length - shown.length;
      const pairs = titles && sideBySide(shown);
      const labels = origins && commitLabels(pairs ? pairs.map(pair => [pair.left, pair.right]) : shown.map(row => [row]), origins);
      const withLabel = (n: number, line: ReactNode) => <Fragment key={`${index}-${n}`}>{labels?.[n] && <CommitLabel label={labels[n]} steps={origins!.steps} onCommit={onCommit} />}{line}</Fragment>;
      return pairs
        ? pairs.map((pair, n) => withLabel(n, <div className="pair">
          <Half row={pair.left} place={places.get(pair.left!)} side="left" onMark={setMarking} /><Half row={pair.right} place={places.get(pair.right!)} side="right" onMark={setMarking} />
        </div>))
        : shown.map((row, n) => withLabel(n, <Line row={row} place={places.get(row)} />));
    })}
    {hidden > 0 && <Button onClick={() => setLimit(limit + ROWS_AT_ONCE)}>{t('showMore', { count: Math.min(hidden, ROWS_AT_ONCE) })}</Button>}
  </div>;
}

/** Names the commit of the lines below. Side by side, one name for both sides if they have the same. */
function CommitLabel({ label, steps, onCommit }: { label: Label; steps: Commit[]; onCommit?: (commit: Commit) => void }) {
  const cells = label.length === 2 && label[0] === label[1] ? [label[0]] : label;
  return <div className={`commit-label ${cells.length === 2 ? 'pair' : ''}`}>{cells.map((origin, side) => <CommitName key={side} onCommit={onCommit} step={origin === undefined ? undefined : origin === null ? null : steps[origin]} />)}</div>;
}

function CommitName({ step, onCommit }: { step: Commit | null | undefined; onCommit?: (commit: Commit) => void }) {
  if (step === undefined) return <div />;
  return step?.commit ? <button type="button" title={commitHint(step)} onClick={() => onCommit?.(step)}><CommitText step={step} /></button> : <div><CommitText step={step} /></div>;
}

export const commitHint = (step: Commit) => [step.subject, [step.time > 0 && dateTime(step.time), step.author].filter(Boolean).join(' · '), step.commit?.slice(0, 7)].filter(Boolean).join('\n');

/** The name of a commit, or why there is none. */
export function CommitText({ step }: { step: Commit | null }) {
  const { t } = useTranslation();
  if (!step) return <span title={t('origin.movedHint')}>{t('origin.moved')}</span>;
  return <><GitCommitHorizontal size={13} aria-hidden="true" /><span>{step.commit ? step.subject : t('origin.open')}</span>{step.commit && step.time > 0 && <time>{dateTime(step.time)}</time>}</>;
}

export const isProse = (path: string) => /\.(md|txt|markdown)$/i.test(path);
const kindOf = (row: Row) => row.old === null ? 'added' : row.new === null ? 'removed' : row.segments.some(s => s.kind !== 'same') ? 'edited' : 'same';
const SIGNS = { added: '+', removed: '−', edited: '~', same: '' };

function Line({ row, place }: { row: Row; place?: number }) {
  const kind = kindOf(row);
  return <LineFrame kind={kind} place={place} number={row.new ?? row.old} sign={SIGNS[kind]}><Text segments={row.segments} /></LineFrame>;
}

/** One version of a line. An edited line shows here only the words this version has. */
function Half({ row, place, side, onMark }: { row: Row | null; place?: number; side: 'left' | 'right'; onMark: (side: 'left' | 'right') => void }) {
  if (!row) return <div className="half is-blank" />;
  const old = side === 'left';
  const kind = kindOf(row);
  const changed = kind === 'same' ? '' : old ? 'removed' : 'added';
  return <div className={`half is-${side}`} onMouseDown={() => onMark(side)}>
    <LineFrame place={place} kind={kind === 'edited' ? `${changed} is-partly` : changed || 'same'} number={old ? row.old : row.new} sign={changed && SIGNS[changed]}>
      <Text segments={row.segments.filter(segment => segment.kind !== (old ? 'added' : 'removed'))} />
    </LineFrame>
  </div>;
}

/** `data-row` leads from a click back to the row. */
const LineFrame = ({ kind, place, number, sign, children }: { kind: string; place?: number; number: number | null; sign: string; children: ReactNode }) =>
  <div className={`line is-${kind}`} data-row={place}>
    <span className="line-number" aria-hidden="true">{number}</span>
    <span className="sign" aria-hidden="true">{sign}</span>
    <span className="text">{children}</span>
  </div>;

const Text = ({ segments }: { segments: Segment[] }) => segments.map((segment, index) =>
  segment.kind === 'added' ? <ins key={index}>{segment.text}</ins>
    : segment.kind === 'removed' ? <del key={index}>{segment.text}</del>
    : <span key={index}>{segment.text}</span>);
