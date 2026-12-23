import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, FileSearch, Maximize2, Minimize2, UnfoldVertical, X } from 'lucide-react';
import { Button, IconButton, Message, Segmented } from '../components/Controls.tsx';
import { FileName } from '../components/FileName.tsx';
import { Select } from '../components/Select.tsx';
import { backend } from '../lib/backend.ts';
import { dateTime } from '../lib/format.ts';
import { foldUnchanged, sideBySide } from '../lib/rows.ts';
import type { Comparison, FileHistory, Layout, Row, Segment, Side } from '../lib/types.ts';
import { useLoad } from '../lib/useLoad.ts';
import type { Selection } from './selection.ts';
import './compare.css';

const ROWS_AT_ONCE = 1500;

/** The two versions for a choice in the list; `null` while the history is loading. */
function sidesFor(choice: string, { path, oldPath, origin }: Selection, history: FileHistory | null): [Side, Side] | null {
  const now: Side = { rev: { kind: 'disk' }, path };
  const nothing: Side = { rev: { kind: 'nothing' }, path };
  if (choice === 'start' && origin.kind === 'start') return [origin.base ? { rev: { kind: 'commit', id: origin.base }, path: oldPath ?? path } : nothing, now];
  if (choice === 'commit' && origin.kind === 'commit') return [{ rev: { kind: 'before', id: origin.id }, path: oldPath ?? path }, { rev: { kind: 'commit', id: origin.id }, path }];
  if (choice === 'nothing') return [nothing, now];
  if (!history) return null;
  const version = choice === 'previous' ? history.versions[history.uncommitted ? 0 : 1] : history.versions.find(v => v.commit === choice);
  return [version ? { rev: { kind: 'commit', id: version.commit }, path: version.path } : nothing, now];
}

interface Props {
  projectId: string; selection: Selection; sinceLastLook: boolean; refresh: number;
  layout: Layout; onLayout: (layout: Layout) => void; expanded: boolean; onExpand: () => void; onClose: () => void;
}

export function ComparePane({ selection, ...props }: Omit<Props, 'selection'> & { selection: Selection | null }) {
  const { t } = useTranslation();
  if (!selection) return <section className="compare is-empty"><FileSearch size={28} aria-hidden="true" /><p>{t('compare.pick')}</p></section>;
  const key = JSON.stringify([props.projectId, selection.path, selection.origin]);
  return <Compare key={key} selection={selection} {...props} />;
}

function Compare({ projectId, selection, sinceLastLook, refresh, layout, onLayout, expanded, onExpand, onClose }: Props) {
  const { t } = useTranslation();
  const { path, origin } = selection;
  const [choice, setChoice] = useState<string>(origin.kind);
  const history = useLoad(() => backend.fileHistory(projectId, path), `${refresh}`, path);
  const sides = sidesFor(choice, selection, history.data);
  const pair = JSON.stringify(sides);
  const comparison = useLoad<Comparison | null>(async () => sides && backend.compare(projectId, ...sides), `${refresh} ${pair}`, pair);

  const options = useMemo(() => [
    ...(origin.kind === 'start' ? [{ value: 'start', label: t(sinceLastLook ? 'compare.seen' : 'compare.start') }] : []),
    ...(origin.kind === 'commit' ? [{ value: 'commit', label: t('compare.commit', { subject: origin.subject }) }] : []),
    { value: 'previous', label: t('compare.previous') },
    ...(history.data?.versions ?? []).filter(v => !v.deleted).map(v => ({ value: v.commit, label: `${dateTime(v.time)} · ${v.subject}` })),
    { value: 'nothing', label: t('compare.nothing') },
  ], [t, origin, sinceLastLook, history.data]);

  const { data } = comparison;
  const titles: [string, string] = choice === 'commit' ? [t('compare.before'), t('compare.after')]
    : [options.find(option => option.value === choice)?.label ?? '', t('compare.now')];
  return <section className="compare" aria-label={path}>
    <header>
      <FileName path={path} />
      <Segmented label={t('compare.layout')} value={layout} onChange={onLayout} options={[{ value: 'inline', label: t('compare.inline') }, { value: 'split', label: t('compare.split') }]} />
      <IconButton label={t(expanded ? 'compare.showList' : 'compare.expand')} onClick={onExpand}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</IconButton>
      <IconButton label={t('close')} onClick={onClose}><X size={16} /></IconButton>
    </header>
    <div className="compare-bar">
      <span>{t('compare.with')}</span>
      <Select value={choice} onChange={setChoice} options={options} label={t('compare.with')} listWidth={460} />
      {choice !== 'commit' && <><ArrowRight size={14} aria-hidden="true" /><span>{t('compare.now')}</span></>}
      {data?.kind === 'text' && <span className="counts" aria-live="polite">
        {data.edited > 0 && <span>{t('compare.edited', { count: data.edited })}</span>}
        {data.added > 0 && <span className="is-added">{t('compare.added', { count: data.added })}</span>}
        {data.removed > 0 && <span className="is-removed">{t('compare.removed', { count: data.removed })}</span>}
      </span>}
    </div>
    <div className="compare-body">
      {origin.kind === 'start' && origin.undone && choice === 'start' && <Message tone="note">{t('undone.note')}{data?.kind === 'same' && ` ${t('undone.gone')}`}</Message>}
      {selection.oldPath && choice !== 'nothing' && <Message tone="note">{t('movedFrom', { path: selection.oldPath })}</Message>}
      {comparison.error || (!sides && history.error)
        ? <Message tone="error">{t(`error.${comparison.error ?? history.error}`)}</Message>
        : !data ? <Message>{t('loading')}</Message>
        : data.kind === 'text' ? <Rows rows={data.rows} prose={/\.(md|txt|markdown)$/i.test(path)} titles={layout === 'split' ? titles : null} />
        : <Message>{t(`compare.${data.kind}`)}</Message>}
    </div>
  </section>;
}

/** With `titles` the two versions stand side by side, otherwise both are in one text. */
function Rows({ rows, prose, titles }: { rows: Row[]; prose: boolean; titles: [string, string] | null }) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState<Set<number>>(new Set());
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  // Marking text should pick one version, not both columns at once.
  const [marking, setMarking] = useState<'left' | 'right'>('right');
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
      return titles
        ? sideBySide(shown).map((pair, n) => <div key={`${index}-${n}`} className="pair">
          <Half row={pair.left} side="left" onMark={setMarking} /><Half row={pair.right} side="right" onMark={setMarking} />
        </div>)
        : shown.map((row, n) => <Line key={`${index}-${n}`} row={row} />);
    })}
    {hidden > 0 && <Button onClick={() => setLimit(limit + ROWS_AT_ONCE)}>{t('showMore', { count: Math.min(hidden, ROWS_AT_ONCE) })}</Button>}
  </div>;
}

const kindOf = (row: Row) => row.old === null ? 'added' : row.new === null ? 'removed' : row.segments.some(s => s.kind !== 'same') ? 'edited' : 'same';
const SIGNS = { added: '+', removed: '−', edited: '~', same: '' };

function Line({ row }: { row: Row }) {
  const kind = kindOf(row);
  return <LineFrame kind={kind} number={row.new ?? row.old} sign={SIGNS[kind]}><Text segments={row.segments} /></LineFrame>;
}

/** One version of a line. An edited line shows here only the words this version has. */
function Half({ row, side, onMark }: { row: Row | null; side: 'left' | 'right'; onMark: (side: 'left' | 'right') => void }) {
  if (!row) return <div className="half is-blank" />;
  const old = side === 'left';
  const kind = kindOf(row);
  const changed = kind === 'same' ? '' : old ? 'removed' : 'added';
  return <div className={`half is-${side}`} onMouseDown={() => onMark(side)}>
    <LineFrame kind={kind === 'edited' ? `${changed} is-partly` : changed || 'same'} number={old ? row.old : row.new} sign={changed && SIGNS[changed]}>
      <Text segments={row.segments.filter(segment => segment.kind !== (old ? 'added' : 'removed'))} />
    </LineFrame>
  </div>;
}

const LineFrame = ({ kind, number, sign, children }: { kind: string; number: number | null; sign: string; children: ReactNode }) =>
  <div className={`line is-${kind}`}>
    <span className="line-number" aria-hidden="true">{number}</span>
    <span className="sign" aria-hidden="true">{sign}</span>
    <span className="text">{children}</span>
  </div>;

const Text = ({ segments }: { segments: Segment[] }) => segments.map((segment, index) =>
  segment.kind === 'added' ? <ins key={index}>{segment.text}</ins>
    : segment.kind === 'removed' ? <del key={index}>{segment.text}</del>
    : <span key={index}>{segment.text}</span>);
