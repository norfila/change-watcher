import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ChevronDown, ChevronUp, FileSearch, Maximize2, Minimize2, Pin, UnfoldVertical, X } from 'lucide-react';
import { Button, IconButton, Message, Segmented } from '../components/Controls.tsx';
import { FileName } from '../components/FileName.tsx';
import { Select } from '../components/Select.tsx';
import { backend } from '../lib/backend.ts';
import { dateTime } from '../lib/format.ts';
import { foldUnchanged, sideBySide } from '../lib/rows.ts';
import { isTyping, useShortcuts } from '../lib/shortcuts.ts';
import type { Comparison, FileHistory, Layout, Row, Segment, Side } from '../lib/types.ts';
import { useLoad } from '../lib/useLoad.ts';
import { markedText } from './Pins.tsx';
import type { Draft } from './Pins.tsx';
import type { Selection } from './selection.ts';
import './compare.css';

const ROWS_AT_ONCE = 1500;
/** As many as `file_history` returns; with that many, the oldest one may not be the first. */
const VERSIONS_LISTED = 100;
/** So long has a file to be on the screen before it counts as opened; passing by is not enough. */
const OPENED_AFTER = 1000;

/** The two versions for a choice in the list; `null` while the history is loading. */
function sidesFor(choice: string, { path, oldPath, origin }: Selection, history: FileHistory | null): [Side, Side] | null {
  const now: Side = { rev: { kind: 'disk' }, path };
  const nothing: Side = { rev: { kind: 'nothing' }, path };
  if (choice === 'start' && origin.kind === 'start') return [origin.base ? { rev: { kind: 'commit', id: origin.base }, path: oldPath ?? path } : nothing, now];
  if (choice === 'pin' && origin.kind === 'pin') return [{ rev: { kind: 'commit', id: origin.base }, path: oldPath ?? path }, now];
  if (choice === 'commit' && origin.kind === 'commit') return [{ rev: { kind: 'before', id: origin.id }, path: oldPath ?? path }, { rev: { kind: 'commit', id: origin.id }, path }];
  if (choice === 'nothing') return [nothing, now];
  if (!history) return null;
  const version = choice === 'previous' ? history.versions[history.uncommitted ? 0 : 1] : history.versions.find(v => v.commit === choice);
  return [version ? { rev: { kind: 'commit', id: version.commit }, path: version.path } : nothing, now];
}

interface Props {
  projectId: string; selection: Selection; sinceLastLook: boolean; refresh: number;
  layout: Layout; onLayout: (layout: Layout) => void; expanded: boolean; onExpand: () => void; onClose: () => void;
  /** Set while it is still to be noted that this file was opened. */
  openKey: string | null; onOpened: () => void;
  onPin: (draft: Draft) => void;
}

export function ComparePane({ selection, ...props }: Omit<Props, 'selection'> & { selection: Selection | null }) {
  const { t } = useTranslation();
  if (!selection) return <section className="compare is-empty"><FileSearch size={28} aria-hidden="true" /><p>{t('compare.pick')}</p></section>;
  const key = JSON.stringify([props.projectId, selection.path, selection.origin]);
  return <Compare key={key} selection={selection} {...props} />;
}

function Compare({ projectId, selection, sinceLastLook, refresh, layout, onLayout, expanded, onExpand, onClose, openKey, onOpened, onPin }: Props) {
  const { t } = useTranslation();
  const { path, origin } = selection;
  const [choice, setChoice] = useState<string>(origin.kind);
  const history = useLoad(() => backend.fileHistory(projectId, path), `${refresh}`, path);
  const sides = sidesFor(choice, selection, history.data);
  const pair = JSON.stringify(sides);
  const comparison = useLoad<Comparison | null>(async () => sides && backend.compare(projectId, ...sides), `${refresh} ${pair}`, pair);

  const options = useMemo(() => [
    ...(origin.kind === 'start' ? [{ value: 'start', label: t(origin.unreadSince !== null ? 'compare.unread' : sinceLastLook ? 'compare.seen' : 'compare.start') }] : []),
    ...(origin.kind === 'commit' ? [{ value: 'commit', label: t('compare.commit', { subject: origin.subject }) }] : []),
    ...(origin.kind === 'pin' ? [{ value: 'pin', label: t('pins.last') }] : []),
    { value: 'previous', label: t('compare.previous') },
    ...(history.data?.versions ?? []).filter(v => !v.deleted).map(v => ({ value: v.commit, label: `${dateTime(v.time)} · ${v.subject}` })),
    { value: 'nothing', label: t('compare.nothing') },
  ], [t, origin, sinceLastLook, history.data]);

  const data = useUnchanged(comparison.data);
  // All of a new file counts as added, so what was taken out of it later would go unnoticed.
  const versions = history.data?.versions ?? [];
  const gone = versions.findIndex(version => version.deleted);
  const kept = gone < 0 ? versions : versions.slice(0, gone);
  const later = kept.length - (history.data?.uncommitted ? 0 : 1);
  const isNew = choice === 'start' && data?.kind === 'text' && data.rows.length > 0 && data.rows.every(row => row.old === null);
  const firstVersion = isNew && later > 0 && versions.length < VERSIONS_LISTED ? kept.at(-1) : undefined;
  const titles: [string, string] = choice === 'commit' ? [t('compare.before'), t('compare.after')]
    : [options.find(option => option.value === choice)?.label ?? '', t('compare.now')];
  const body = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<Step | null>(null);
  useEffect(() => { clearStep(body.current); setStep(null); }, [data, layout]);
  const go = (by: 1 | -1) => { const next = stepTo(body.current, by); if (next) setStep(next); };
  const pin = () => onPin({ text: markedText(body.current), path });
  useShortcuts((event, target) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key.toLowerCase() === 'p' && !isTyping(target)) { event.preventDefault(); pin(); }
    if (event.key !== 'F8') return;
    event.preventDefault();
    go(event.shiftKey ? -1 : 1);
  });

  const noted = useRef(onOpened);
  noted.current = onOpened;
  const shown = data !== null && choice === 'start';
  useEffect(() => {
    if (!shown || openKey === null) return;
    const timer = setTimeout(() => noted.current(), OPENED_AFTER);
    return () => clearTimeout(timer);
  }, [shown, openKey]);

  // With the list hidden its rows can't have the focus, so the text takes it.
  useEffect(() => { if (expanded) body.current?.focus(); }, [expanded]);

  return <section className="compare" aria-label={path}>
    <header>
      <FileName path={path} />
      <Segmented label={t('compare.layout')} value={layout} onChange={onLayout} options={[{ value: 'inline', label: t('compare.inline') }, { value: 'split', label: t('compare.split') }]} />
      {/* Pressing the button must not take the mark off the text. */}
      <IconButton label={t('pins.add')} onMouseDown={event => event.preventDefault()} onClick={pin}><Pin size={15} /></IconButton>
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
      {data?.kind === 'text' && data.edited + data.added + data.removed > 0 && <span className="steps">
        <span aria-live="polite">{step && t('compare.step', { now: step.now, of: `${step.of}${step.more ? '+' : ''}` })}</span>
        <IconButton label={t('compare.previousChange')} onClick={() => go(-1)}><ChevronUp size={16} /></IconButton>
        <IconButton label={t('compare.nextChange')} onClick={() => go(1)}><ChevronDown size={16} /></IconButton>
      </span>}
    </div>
    <div className="compare-body" ref={body} tabIndex={0}>
      {origin.kind === 'start' && origin.undone && choice === 'start' && <Message tone="note">{t('undone.note')}{data?.kind === 'same' && ` ${t('undone.gone')}`}</Message>}
      {origin.kind === 'start' && origin.unreadSince !== null && choice === 'start' && <Message tone="note">{t('unread.note', { date: dateTime(origin.unreadSince) })}</Message>}
      {origin.kind === 'pin' && choice === 'pin' && <Message tone="note">{t('pins.note', { text: origin.text })}</Message>}
      {firstVersion && <div className="message note is-new-file"><span>{t('newFile.note', { count: later })}</span><Button onClick={() => setChoice(firstVersion.commit)}>{t('newFile.show')}</Button></div>}
      {selection.oldPath && choice !== 'nothing' && <Message tone="note">{t('movedFrom', { path: selection.oldPath })}</Message>}
      {comparison.error || (!sides && history.error)
        ? <Message tone="error">{t(`error.${comparison.error ?? history.error}`)}</Message>
        : !data ? <Message>{t('loading')}</Message>
        : data.kind === 'text' ? <Rows rows={data.rows} prose={/\.(md|txt|markdown)$/i.test(path)} titles={layout === 'split' ? titles : null} />
        : <Message>{t(`compare.${data.kind}`)}</Message>}
    </div>
  </section>;
}

/** Keeps the same object as long as the content is the same, so that a refresh does not lose the place in the text. */
function useUnchanged<T>(value: T): T {
  const kept = useRef(value);
  if (kept.current !== value && JSON.stringify(kept.current) !== JSON.stringify(value)) kept.current = value;
  return kept.current;
}

interface Step { now: number; of: number; more: boolean }

const isChanged = (row: Element) => !row.matches('.is-titles') && (row.matches('.line:not(.is-same)') || !!row.querySelector('.line:not(.is-same), .is-blank'));
const clearStep = (body: HTMLElement | null) => body?.querySelectorAll('[data-step]').forEach(row => row.removeAttribute('data-step'));

/** Marks the next or previous change and brings it into view. Changed rows without a gap are one change. */
function stepTo(body: HTMLElement | null, by: 1 | -1): Step | null {
  const changes: Element[][] = [];
  let before = false;
  for (const row of body?.querySelectorAll('.rows > *') ?? []) {
    const changed = isChanged(row);
    if (changed && !before) changes.push([row]);
    else if (changed) changes.at(-1)?.push(row);
    before = changed;
  }
  if (!changes.length) return null;
  const now = changes.findIndex(rows => rows[0].hasAttribute('data-step'));
  const more = body?.querySelector<HTMLElement>('.rows > .button');
  if (more && by > 0 && now === changes.length - 1) {
    // The rest of a very long file is only shown on request.
    more.click();
    return stepTo(body, by);
  }
  const next = now < 0 ? (by > 0 ? 0 : changes.length - 1) : Math.min(changes.length - 1, Math.max(0, now + by));
  clearStep(body);
  for (const row of changes[next]) row.setAttribute('data-step', '');
  changes[next][0].scrollIntoView({ block: 'center' });
  return { now: next + 1, of: changes.length, more: !!more };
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
