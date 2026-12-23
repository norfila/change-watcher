import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, FileSearch, UnfoldVertical, X } from 'lucide-react';
import { Button, IconButton, Message } from '../components/Controls.tsx';
import { FileName } from '../components/FileName.tsx';
import { Select } from '../components/Select.tsx';
import { backend } from '../lib/backend.ts';
import { dateTime } from '../lib/format.ts';
import { foldUnchanged } from '../lib/rows.ts';
import type { Comparison, FileHistory, Row, Side } from '../lib/types.ts';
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

export function ComparePane({ projectId, selection, sinceLastLook, refresh, onClose }: { projectId: string; selection: Selection | null; sinceLastLook: boolean; refresh: number; onClose: () => void }) {
  const { t } = useTranslation();
  if (!selection) return <section className="compare is-empty"><FileSearch size={28} aria-hidden="true" /><p>{t('compare.pick')}</p></section>;
  const key = JSON.stringify([projectId, selection.path, selection.origin]);
  return <Compare key={key} {...{ projectId, selection, sinceLastLook, refresh, onClose }} />;
}

function Compare({ projectId, selection, sinceLastLook, refresh, onClose }: { projectId: string; selection: Selection; sinceLastLook: boolean; refresh: number; onClose: () => void }) {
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
  return <section className="compare" aria-label={path}>
    <header>
      <FileName path={path} />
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
      {selection.oldPath && choice !== 'nothing' && <Message tone="note">{t('movedFrom', { path: selection.oldPath })}</Message>}
      {comparison.error || (!sides && history.error)
        ? <Message tone="error">{t(`error.${comparison.error ?? history.error}`)}</Message>
        : !data ? <Message>{t('loading')}</Message>
        : data.kind === 'text' ? <Rows rows={data.rows} prose={/\.(md|txt|markdown)$/i.test(path)} />
        : <Message>{t(`compare.${data.kind}`)}</Message>}
    </div>
  </section>;
}

function Rows({ rows, prose }: { rows: Row[]; prose: boolean }) {
  const { t } = useTranslation();
  const [opened, setOpened] = useState<Set<number>>(new Set());
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  const parts = useMemo(() => foldUnchanged(rows), [rows]);
  useEffect(() => { setOpened(new Set()); setLimit(ROWS_AT_ONCE); }, [rows]);
  let left = limit;
  let hidden = 0;
  return <div className={`rows ${prose ? 'is-prose' : ''}`}>
    {parts.map((part, index) => {
      if (part.kind === 'gap' && !opened.has(part.start)) return left > 0 && <button key={index} type="button" className="gap" onClick={() => setOpened(new Set(opened).add(part.start))}>
        <UnfoldVertical size={13} aria-hidden="true" />{t('compare.gap', { count: part.rows.length })}
      </button>;
      const shown = part.rows.slice(0, Math.max(0, left));
      left -= shown.length;
      hidden += part.rows.length - shown.length;
      return shown.map((row, n) => <Line key={`${index}-${n}`} row={row} />);
    })}
    {hidden > 0 && <Button onClick={() => setLimit(limit + ROWS_AT_ONCE)}>{t('showMore', { count: Math.min(hidden, ROWS_AT_ONCE) })}</Button>}
  </div>;
}

function Line({ row }: { row: Row }) {
  const kind = row.old === null ? 'added' : row.new === null ? 'removed' : row.segments.some(s => s.kind !== 'same') ? 'edited' : 'same';
  return <div className={`line is-${kind}`}>
    <span className="line-number" aria-hidden="true">{row.new ?? row.old}</span>
    <span className="sign" aria-hidden="true">{{ added: '+', removed: '−', edited: '~', same: '' }[kind]}</span>
    <span className="text">{row.segments.map((segment, index) =>
      segment.kind === 'added' ? <ins key={index}>{segment.text}</ins>
        : segment.kind === 'removed' ? <del key={index}>{segment.text}</del>
        : <span key={index}>{segment.text}</span>)}</span>
  </div>;
}
