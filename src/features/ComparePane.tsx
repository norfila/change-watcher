import { useEffect, useMemo, useRef, useState } from 'react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ChartNoAxesColumn, ChevronDown, ChevronUp, FileSearch, GitCommitHorizontal, Maximize2, Minimize2, Pin, X } from 'lucide-react';
import { Button, IconButton, Loading, Message, Segmented } from '../components/Controls.tsx';
import { FileName } from '../components/FileName.tsx';
import { LineCounts } from '../components/LineCounts.tsx';
import { Select } from '../components/Select.tsx';
import { backend } from '../lib/backend.ts';
import { dateTime } from '../lib/format.ts';
import { lifeOf } from '../lib/life.ts';
import { commitAt } from '../lib/rows.ts';
import { isTyping, useShortcuts } from '../lib/shortcuts.ts';
import type { Comparison, FileHistory, Layout, Origins, Side, Since, Step as Commit } from '../lib/types.ts';
import { useLoad } from '../lib/useLoad.ts';
import { CommitDialog } from './CommitDialog.tsx';
import { LifeStrip, OPEN } from './LifeStrip.tsx';
import { CommitText, commitHint, isProse, Rows } from './Rows.tsx';
import { markedText } from './Pins.tsx';
import type { Draft } from './Pins.tsx';
import type { Selection } from './selection.ts';
import './compare.css';

/** As many as `file_history` returns; with that many, the oldest one may not be the first. */
const VERSIONS_LISTED = 100;
/** So long has a file to be on the screen before it counts as opened; passing by is not enough. */
const OPENED_AFTER = 1000;

/** Before the id of a commit: only what that commit changed. */
const ONLY = 'only ';

/** The two versions for a choice in the list; `null` while the history is loading. */
function sidesFor(choice: string, { path, oldPath, origin }: Selection, history: FileHistory | null): [Side, Side] | null {
  const disk: Side = { rev: { kind: 'disk' }, path };
  const now: Side = origin.kind === 'branch' ? { rev: { kind: 'commit', id: origin.tip }, path } : disk;
  const nothing: Side = { rev: { kind: 'nothing' }, path };
  if (choice === 'here') return [{ ...disk, path: oldPath ?? path }, now];
  if (choice === origin.kind && (origin.kind === 'start' || origin.kind === 'branch')) return [origin.base ? { rev: { kind: 'commit', id: origin.base }, path: oldPath ?? path } : nothing, now];
  if (choice === 'pin' && origin.kind === 'pin') return [{ rev: { kind: 'commit', id: origin.base }, path: oldPath ?? path }, now];
  if (choice === 'commit' && origin.kind === 'commit') return [{ rev: { kind: 'before', id: origin.id }, path: oldPath ?? path }, { rev: { kind: 'commit', id: origin.id }, path }];
  if (choice === 'nothing') return [nothing, now];
  if (!history) return null;
  if (choice.startsWith(ONLY)) {
    const index = history.versions.findIndex(({ commit }) => ONLY + commit === choice);
    // It is gone if the history was rewritten in the meantime.
    if (index < 0) return sidesFor(origin.kind, { path, oldPath, origin }, history);
    const { commit: id, path: name } = history.versions[index];
    return [{ rev: { kind: 'before', id }, path: history.versions[index + 1]?.path ?? name }, { rev: { kind: 'commit', id }, path: name }];
  }
  const version = choice === 'previous' ? history.versions[history.uncommitted ? 0 : 1] : history.versions.find(v => v.commit === choice);
  return [version ? { rev: { kind: 'commit', id: version.commit }, path: version.path } : nothing, now];
}

interface Props {
  projectId: string; selection: Selection; refresh: number;
  /** What the start of the comparison is called. */
  startName: 'compare.seen' | 'compare.start' | 'compare.committed';
  layout: Layout; onLayout: (layout: Layout) => void; commitNames: boolean; onCommitNames: (shown: boolean) => void; life: boolean; onLife: (shown: boolean) => void; expanded: boolean; onExpand: () => void; onClose: () => void;
  /** Set while it is still to be noted that this file was opened. */
  openKey: string | null; onOpened: () => void;
  onPin: (draft: Draft) => void;
  /** Lines were removed from the file since the start, whether the comparison shows it or not. */
  cutLater: boolean;
}

export function ComparePane({ selection, ...props }: Omit<Props, 'selection'> & { selection: Selection | null }) {
  const { t } = useTranslation();
  if (!selection) return <section className="compare is-empty"><FileSearch size={28} aria-hidden="true" /><p>{t('compare.pick')}</p></section>;
  const key = JSON.stringify([props.projectId, selection.path, selection.origin]);
  return <Compare key={key} selection={selection} {...props} />;
}

function Compare({ projectId, selection, startName, refresh, layout, onLayout, commitNames, onCommitNames, life, onLife, expanded, onExpand, onClose, openKey, onOpened, onPin, cutLater }: Props) {
  const { t } = useTranslation();
  const { path, origin } = selection;
  const [choice, setChoice] = useState<string>(origin.kind);
  const history = useLoad(() => backend.fileHistory(projectId, path, origin.kind === 'branch' ? origin.tip : null), `${refresh}`, path);
  const sides = sidesFor(choice, selection, history.data);
  const pair = JSON.stringify(sides);
  const comparison = useLoad<Comparison | null>(async () => sides && backend.compare(projectId, ...sides), `${refresh} ${pair}`, pair);

  const versions = history.data?.versions ?? [];
  // On the screen is what this one commit changed.
  const only = choice === 'commit' && origin.kind === 'commit' ? { commit: origin.id, subject: origin.subject } : versions.find(({ commit }) => ONLY + commit === choice);

  const options = useMemo(() => [
    ...(origin.kind === 'start' ? [{ value: 'start', label: t(origin.base === null ? 'compare.none' : origin.unreadSince !== null ? 'compare.unread' : origin.brief ? 'compare.brief' : startName) }] : []),
    ...(origin.kind === 'commit' ? [{ value: 'commit', label: t('compare.commit', { subject: origin.subject }) }] : []),
    ...(origin.kind === 'pin' ? [{ value: 'pin', label: t('pins.last') }] : []),
    ...(origin.kind === 'branch' ? [{ value: 'branch', label: origin.apart ? t('branch.newest', { here: origin.here }) : t('branch.split') }, { value: 'here', label: t('branch.folder', { here: origin.here }) }] : []),
    ...(only && choice !== 'commit' ? [{ value: choice, label: t('compare.commit', { subject: only.subject }) }] : []),
    { value: 'previous', label: t('compare.previous') },
    ...(history.data?.versions ?? []).filter(v => !v.deleted).map(v => ({ value: v.commit, label: `${dateTime(v.time)} · ${v.subject}` })),
    { value: 'nothing', label: t('compare.nothing') },
  ], [t, origin, startName, history.data, choice]);

  const data = useUnchanged(comparison.data);
  const nowLabel = origin.kind === 'branch' ? origin.name : t('compare.now');
  // Between the folder and another branch there is no line of commits to follow.
  const traced = !only && choice !== 'here';
  const origins = useOrigins(projectId, data?.kind === 'text' && traced ? sides : null, data, refresh);
  // All of a new file counts as added, so what was taken out of it later would go unnoticed.
  const gone = versions.findIndex(version => version.deleted);
  const kept = gone < 0 ? versions : versions.slice(0, gone);
  const later = kept.length - (history.data?.uncommitted ? 0 : 1);
  const isNew = choice === 'start' && data?.kind === 'text' && data.rows.length > 0 && data.rows.every(row => row.old === null);
  const firstVersion = isNew && later > 0 && versions.length < VERSIONS_LISTED ? kept.at(-1) : undefined;
  const titles: [string, string] = only ? [t('compare.before'), t('compare.after')]
    : [options.find(option => option.value === choice)?.label ?? '', nowLabel];
  const body = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState<Step | null>(null);
  const [details, setDetails] = useState<Commit | null>(null);
  useEffect(() => { clearStep(body.current); setStep(null); }, [data, layout]);
  const go = (by: 1 | -1) => { const next = stepTo(body.current, by); if (next) setStep(next); };
  function onPick(event: MouseEvent) {
    // Marking text is not a choice, and buttons have their own use.
    if (!(event.target instanceof Element) || event.target.closest('button') || !window.getSelection()?.isCollapsed) return;
    // A click beside the changes keeps the place, so that F8 goes on from there.
    const next = stepAt(body.current, event.target);
    if (next) setStep(next);
  }
  // The commit of the chosen change; opened from a commit, it is that one.
  const at = step && data?.kind === 'text' && origins.data ? commitAt(data.rows, origins.data, step.row, step.rows) : null;
  const behind: Commit | null = only ? { ...only, time: versions.find(version => version.commit === only.commit)?.time ?? 0, author: '' }
    : at && at.origin !== null ? origins.data!.steps[at.origin] : null;
  const open = !!history.data?.uncommitted;
  const hasLife = versions.length > 0 && versions.length + (open ? 1 : 0) > 1 && (!!only || !data || data.kind === 'text' || data.kind === 'same');
  const moments = useMoments(projectId, selection, life && hasLife ? history.data : null, refresh);
  /** Picking the same bar again leads back to where one was. */
  function pick(id: string) {
    const next = id === OPEN ? 'previous' : origin.kind === 'commit' && id === origin.id ? 'commit' : ONLY + id;
    setChoice(next === choice ? origin.kind : next);
  }
  const movedFrom = only && sides ? (sides[0].path !== sides[1].path ? sides[0].path : null) : choice !== 'nothing' ? selection.oldPath : null;
  // A pinned sentence is guarded in the folder, so it has to come from there.
  const canPin = origin.kind !== 'branch';
  const pin = () => onPin({ text: markedText(body.current), path });
  useShortcuts((event, target) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key.toLowerCase() === 'p' && canPin && !isTyping(target)) { event.preventDefault(); pin(); }
    if (event.key.toLowerCase() === 'c' && behind?.commit && !isTyping(target)) { event.preventDefault(); setDetails(behind); }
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
      {hasLife && <IconButton label={t('life.toggle')} aria-pressed={life} onClick={() => onLife(!life)}><ChartNoAxesColumn size={16} /></IconButton>}
      {traced && <IconButton label={t('origin.toggle')} aria-pressed={commitNames} onClick={() => onCommitNames(!commitNames)}><GitCommitHorizontal size={16} /></IconButton>}
      {/* Pressing the button must not take the mark off the text. */}
      {canPin && <IconButton label={t('pins.add')} onMouseDown={event => event.preventDefault()} onClick={pin}><Pin size={15} /></IconButton>}
      <IconButton label={t(expanded ? 'compare.showList' : 'compare.expand')} onClick={onExpand}>{expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}</IconButton>
      <IconButton label={t('close')} onClick={onClose}><X size={16} /></IconButton>
    </header>
    <div className="compare-bar">
      <span>{t('compare.with')}</span>
      <Select value={choice} onChange={setChoice} options={options} label={t('compare.with')} listWidth={460} />
      {!only && <><ArrowRight size={14} aria-hidden="true" /><span className="compare-now">{nowLabel}</span></>}
      {data?.kind === 'text' && <LineCounts added={data.added + data.edited} removed={data.removed + data.edited} />}
      {data?.kind === 'text' && data.edited + data.added + data.removed > 0 && <span className="steps">
        <span aria-live="polite">{step && t('compare.step', { now: step.now, of: `${step.of}${step.more ? '+' : ''}` })}</span>
        <IconButton label={t('compare.previousChange')} aria-disabled={step?.now === 1} onClick={() => go(-1)}><ChevronUp size={16} /></IconButton>
        <IconButton label={t('compare.nextChange')} aria-disabled={!!step && step.now === step.of && !step.more} onClick={() => go(1)}><ChevronDown size={16} /></IconButton>
      </span>}
    </div>
    {moments && <LifeStrip moments={moments} whole={versions.length < VERSIONS_LISTED} shown={only?.commit ?? (choice === 'previous' && open ? OPEN : null)} onPick={pick} />}
    <div className="compare-body" ref={body} tabIndex={0} onClick={onPick}>
      {origin.kind === 'start' && origin.undone && choice === 'start' && <Message tone="note">{t('undone.note')}{data?.kind === 'same' && ` ${t('undone.gone')}`}</Message>}
      {origin.kind === 'start' && origin.brief && choice === 'start' && <Message tone="note">{t('compare.briefNote')}</Message>}
      {origin.kind === 'start' && origin.unreadSince !== null && choice === 'start' && <Message tone="note">{t('unread.note', { date: dateTime(origin.unreadSince) })}</Message>}
      {origin.kind === 'pin' && choice === 'pin' && <Message tone="note">{t('pins.note', { text: origin.text })}</Message>}
      {/* Without this, a file with many changes and no difference looks like a mistake. */}
      {data?.kind === 'same' && choice === 'start' && origin.kind === 'start' && !origin.undone && hasLife && versions[0].commit !== origin.base && <div className="message note is-new-file"><span>{t('life.same')}</span>{!life && <Button onClick={() => onLife(true)}>{t('life.show')}</Button>}</div>}
      {firstVersion && <div className="message note is-new-file"><span>{t('newFile.note', { count: later })}{cutLater && ` ${t('newFile.cut')}`}</span><Button onClick={() => setChoice(firstVersion.commit)}>{t('newFile.show')}</Button></div>}
      {movedFrom && <Message tone="note">{t('movedFrom', { path: movedFrom })}</Message>}
      {comparison.error || (!sides && history.error)
        ? <Message tone="error">{t(`error.${comparison.error ?? history.error}`)}</Message>
        : !data ? <Loading />
        : data.kind === 'text' ? <Rows rows={data.rows} prose={isProse(path)} titles={layout === 'split' ? titles : null} origins={commitNames ? origins.data : null} onCommit={setDetails} />
        : <Message>{t(`compare.${data.kind}`)}</Message>}
    </div>
    {data?.kind === 'text' && choice !== 'here' && <footer className="commit-line" aria-live="polite">
      {behind?.commit ? <button type="button" title={commitHint(behind)} onClick={() => setDetails(behind)}><CommitText step={behind} /><strong>{t('origin.details')}</strong></button>
        : !step ? <span>{t('origin.pick')}</span>
        : origins.busy ? <span>{t('loading')}</span>
        // Without a common commit, a line that is missing was not taken out by anyone, nor moved.
        : origins.data && !(origin.kind === 'branch' && origin.apart) ? <span className="commit-none"><CommitText step={behind} /></span>
        : <span>{t('origin.unknown')}</span>}
      {!!at?.others && <span title={t('origin.othersHint')}>{t('origin.others', { count: at.others })}</span>}
    </footer>}
    {details?.commit && <CommitDialog projectId={projectId} commit={details.commit} subject={details.subject} path={versions.find(version => version.commit === details.commit)?.path ?? path} onClose={() => setDetails(null)} />}
  </section>;
}

/** Keeps the same object as long as the content is the same, so that a refresh does not lose the place in the text. */
function useUnchanged<T>(value: T): T {
  const kept = useRef(value);
  if (kept.current !== value && JSON.stringify(kept.current) !== JSON.stringify(value)) kept.current = value;
  return kept.current;
}

/** Every change of the file with its numbers, once the strip is open. */
function useMoments(projectId: string, { path, origin }: Selection, history: FileHistory | null, refresh: number) {
  const newest = history?.versions[0];
  const { data } = useLoad(async () => {
    const [counts, open] = await Promise.all([
      backend.versionCounts(projectId, path, origin.kind === 'branch' ? origin.tip : null),
      history?.uncommitted && newest ? backend.lineCounts(projectId, [{ path, oldPath: newest.path, base: newest.commit, to: null }]) : null,
    ]);
    return { counts, open: open?.[path] ?? null };
  }, newest ? `${refresh} ${newest.commit} ${history.uncommitted}` : null, path);
  return useMemo(() => history && data ? lifeOf(history.versions, data.counts, data.open) : null, [history, data]);
}

const commitOf = ({ rev }: Side) => rev.kind === 'commit' ? rev.id : null;

/** The commits behind the changes. They come after the text and are only shown with the text they belong to. */
function useOrigins(projectId: string, sides: [Side, Side] | null, data: Comparison | null, refresh: number): { data: Origins | null; busy: boolean } {
  const [found, setFound] = useState<{ data: Comparison | null; origins: Origins | null }>({ data: null, origins: null });
  const file = sides && JSON.stringify({ path: sides[1].path, oldPath: sides[0].path, base: commitOf(sides[0]), to: commitOf(sides[1]) } satisfies Since);
  useEffect(() => {
    if (!file) return;
    let current = true;
    // The comparison is complete without them, so a failure only leaves them out.
    backend.origins(projectId, JSON.parse(file)).catch(() => null).then(origins => { if (current) setFound({ data, origins }); });
    return () => { current = false; };
  }, [projectId, file, data, refresh]);
  const current = found.data === data;
  return { data: file && current ? found.origins : null, busy: !!file && !current };
}

/** The chosen change: which one it is, its rows, and the row that was clicked or is the first. */
interface Step { now: number; of: number; more: boolean; row: number; rows: number[] }

const isChanged = (row: Element) => !row.matches('.is-titles') && (row.matches('.line:not(.is-same)') || !!row.querySelector('.line:not(.is-same), .is-blank'));
const clearStep = (body: HTMLElement | null) => body?.querySelectorAll('[data-step]').forEach(row => row.removeAttribute('data-step'));

/** The changes in the text. Changed rows without a gap are one change. */
function changesIn(body: HTMLElement | null): Element[][] {
  const changes: Element[][] = [];
  let before = false;
  for (const row of body?.querySelectorAll('.rows > :not(.commit-label)') ?? []) {
    const changed = isChanged(row);
    if (changed && !before) changes.push([row]);
    else if (changed) changes.at(-1)?.push(row);
    before = changed;
  }
  return changes;
}

const placesIn = (row: Element) => [row, ...row.querySelectorAll('[data-row]')].flatMap(line => line instanceof HTMLElement && line.dataset.row ? Number(line.dataset.row) : []);
const moreOf = (body: HTMLElement | null) => body?.querySelector<HTMLElement>('.rows > .button');

function mark(body: HTMLElement | null, changes: Element[][], index: number, row?: number): Step {
  clearStep(body);
  for (const element of changes[index]) element.setAttribute('data-step', '');
  const rows = changes[index].flatMap(placesIn);
  return { now: index + 1, of: changes.length, more: !!moreOf(body), row: row ?? rows[0], rows };
}

/** Marks the change that was clicked. */
function stepAt(body: HTMLElement | null, target: Element): Step | null {
  const changes = changesIn(body);
  const index = changes.findIndex(rows => rows.some(row => row.contains(target)));
  if (index < 0) return null;
  const line = target.closest('[data-row]') ?? changes[index].find(row => row.contains(target))!;
  return mark(body, changes, index, placesIn(line)[0]);
}

/** Marks the next or previous change and brings it into view. */
function stepTo(body: HTMLElement | null, by: 1 | -1): Step | null {
  const changes = changesIn(body);
  if (!changes.length) return null;
  const now = changes.findIndex(rows => rows[0].hasAttribute('data-step'));
  const more = moreOf(body);
  if (more && by > 0 && now === changes.length - 1) {
    // The rest of a very long file is only shown on request.
    more.click();
    return stepTo(body, by);
  }
  const next = now < 0 ? (by > 0 ? 0 : changes.length - 1) : Math.min(changes.length - 1, Math.max(0, now + by));
  changes[next][0].scrollIntoView({ block: 'center' });
  return mark(body, changes, next);
}
