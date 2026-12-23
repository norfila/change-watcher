import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCheck, GitBranch, Pin, RefreshCw, Trash2 } from 'lucide-react';
import { Button, IconButton, Message } from '../components/Controls.tsx';
import { Select } from '../components/Select.tsx';
import { backend } from '../lib/backend.ts';
import { dateTime, number } from '../lib/format.ts';
import type { Change, Overview, Preferences, Project, Since } from '../lib/types.ts';
import { Splitter, paneStyle } from '../components/Splitter.tsx';
import type { Resize } from '../components/Splitter.tsx';
import { needsLook } from '../lib/usePins.ts';
import type { PinCheck } from '../lib/usePins.ts';
import { isOpened } from '../lib/seen.ts';
import { openNeighbour, useListKeys } from '../lib/shortcuts.ts';
import { useLoad, type Loaded } from '../lib/useLoad.ts';
import { ChangesView } from './ChangesView.tsx';
import { ComparePane } from './ComparePane.tsx';
import type { Target } from './HomePage.tsx';
import { HeatView } from './HeatView.tsx';
import { PinAlerts } from './Pins.tsx';
import type { Draft, PinActions } from './Pins.tsx';
import { RecentView } from './RecentView.tsx';
import { selectChange } from './selection.ts';
import type { Selection } from './selection.ts';

/** Lines are counted for this many files at most; every one of them has to be read. */
const FILES_COUNTED = 3000;
const VIEWS = ['changes', 'recent', 'heat'] as const;

interface Props {
  project: Project; preferences: Preferences; sinceLook: Loaded<Overview> | undefined; refresh: number; first: Target;
  pins: PinCheck[] | undefined; pinActions: PinActions; onPin: (draft: Draft) => void;
  onRefresh: () => void; onStar: (path: string) => void; onRemove: () => void; onPreference: (change: Partial<Preferences>) => void; onResize: Resize;
  onOpened: (path: string, change: Change | undefined) => void; onForget: (path?: string) => void;
  onSeenAll: (overview: Overview) => void; onSeenFile: (overview: Overview, change: Change) => void;
}

export function ProjectPage({ project, preferences, sinceLook, refresh, first, pins, pinActions, onPin, onRefresh, onStar, onRemove, onPreference, onResize, onOpened, onForget, onSeenAll, onSeenFile }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<(typeof VIEWS)[number]>('changes');
  const [start, setStart] = useState('seen');
  const [range, setRange] = useState('14');
  const [selection, setSelection] = useState<Selection | null>(first.selection ?? null);
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useState(first.filter ?? '');
  const list = useRef<HTMLDivElement>(null);

  const days = start === 'seen' ? null : Number(start);
  const chosen = useLoad<Overview | null>(async () => days === null ? null : backend.overview(project.id, days), `${refresh} ${start}`, start);
  // Counted after the list is there, because it takes longer.
  const removed = useLoad(() => backend.removedLines(project.id, days ?? project.seen), `${refresh} ${start} ${project.seen.at} ${project.seen.commit}`, `${start} ${project.seen.at}`);
  const recent = useLoad(() => backend.recent(project.id, Number(range)), `${refresh} ${range}`, range);
  const overview = days === null ? sinceLook ?? { data: null, error: null, busy: true } : chosen;
  const { data } = overview;
  // Everything since the last look is marked, so that is what has to be on the screen.
  const sinceSeen = view === 'changes' && days === null;
  const canMark = sinceSeen && !filter.trim();
  const close = () => { setSelection(null); setExpanded(false); };
  useListKeys({ list: () => list.current, selected: selection !== null, onClose: close });
  /** Goes on to the next file before the open one leaves the list. */
  function leave(path: string, mark: () => void) {
    if (selection?.path === path && !openNeighbour(list.current)) { close(); list.current?.focus(); }
    mark();
  }
  // Exactly what opens with a click, so that the list has the numbers of the comparison.
  const { seen } = project;
  const [sides, sidesKey] = useMemo(() => {
    const files = (data?.changes ?? []).slice(0, FILES_COUNTED).map(change => ({ change, selected: selectChange(change, seen) }));
    const sides = files.map(({ change, selected }): Since => ({ path: change.path, oldPath: selected.oldPath, base: selected.origin.kind === 'start' ? selected.origin.base : null }));
    return [sides, JSON.stringify([sides, files.map(({ change }) => change.fingerprint)])];
  }, [data, seen]);
  const counts = useLoad(async () => sides.length ? backend.lineCounts(project.id, sides) : {}, sidesKey, start);
  // Something to note down once the open file has been on the screen for a moment.
  const opened = sinceSeen && selection?.origin.kind === 'start' ? data?.changes.find(change => change.path === selection.path) : undefined;
  const skipped = sinceSeen && selection ? project.seen.unread[selection.path] : undefined;
  const openKey = (opened && !isOpened(project.seen, opened)) || (skipped && !skipped.opened) ? `${selection?.path} ${opened?.fingerprint}` : null;
  const lastDays = (count: number) => ({ value: String(count), label: t('start.days', { count }) });
  const wide = view === 'heat' && !selection;
  const shape = wide ? 'is-wide' : selection && expanded ? 'is-expanded' : preferences.layout === 'split' ? 'is-split' : '';

  const pane = preferences.layout === 'split' ? 'split' : 'list';

  return <main className="page" data-project={project.id}>
    <header className="page-head">
      <div className="page-title">
        <h1>{project.name}</h1>
        <p className="facts"><span title={project.path}>{project.path}</span>
          {data && <span><GitBranch size={13} aria-hidden="true" />{data.branch ?? t('summary.noBranch')}</span>}</p>
      </div>
      <IconButton label={t('pins.title')} onClick={() => onPin({ text: '', path: null })}><Pin size={16} /></IconButton>
      <IconButton label={t('remove.action')} onClick={onRemove}><Trash2 size={16} /></IconButton>
      <IconButton label={t('refresh')} className={overview.busy ? 'is-busy' : ''} onClick={onRefresh}><RefreshCw size={16} /></IconButton>
      <Button primary disabled={!data || !canMark} title={canMark ? undefined : t('markAllWhere')} onClick={() => { if (data) onSeenAll(data); close(); }}><CheckCheck size={16} aria-hidden="true" />{t('markAll')}</Button>
    </header>
    <nav className="tabs" aria-label={t('tab.label')}>
      {VIEWS.map(name => <button key={name} type="button" aria-current={view === name || undefined} onClick={() => { setView(name); setSelection(null); }}>{t(`tab.${name}`)}</button>)}
      <span className="tabs-end">{view === 'changes'
        ? <><span className="facts">{data && <><span>{t('summary.files', { count: data.changes.length, })}</span><span>{t('summary.commits', { count: data.commits })}</span>{data.uncommitted > 0 && <span>{t('summary.uncommitted', { count: data.uncommitted, formatted: number(data.uncommitted) })}</span>}</>}</span>
          <Select label={t('start.label')} value={start} onChange={value => { setStart(value); setSelection(null); }} options={[
            { value: 'seen', label: project.seen.at ? t('start.seen', { date: dateTime(project.seen.at) }) : t('start.never') }, lastDays(1), lastDays(7), lastDays(30)]} /></>
        : <Select label={t('recent.range')} value={range} onChange={setRange} options={[7, 14, 30].map(lastDays)} />}</span>
    </nav>
    {pins?.some(needsLook) && <div className="pin-alerts"><PinAlerts {...{ project, ...pinActions }} checks={pins} onOpen={lost => { setView('changes'); setSelection(lost); }} /></div>}
    <div className={`columns ${shape}`} style={paneStyle(preferences.panes, pane)}>
      <div className="list" ref={list} tabIndex={-1}>
        {view === 'changes'
          ? overview.error ? <Message tone="error">{t(`error.${overview.error}`)}</Message>
            : !data ? <Message>{t('loading')}</Message>
            : <>{data.startLost && <Message tone="note">{t('startLost')}</Message>}
              <ChangesView {...{ project, preferences, selection, onStar, filter }} removed={removed.data} counts={counts.data} onView={files => onPreference({ files })} overview={data} onFilter={setFilter} onSelect={setSelection}
                onSeen={sinceSeen ? change => leave(change.path, () => onSeenFile(data, change)) : undefined}
                onForget={sinceSeen ? path => path === undefined ? onForget() : leave(path, () => onForget(path)) : undefined} /></>
          : recent.error ? <Message tone="error">{t(`error.${recent.error}`)}</Message>
          : !recent.data ? <Message>{t('loading')}</Message>
          : view === 'recent' ? <RecentView recent={recent.data} selection={selection} onSelect={setSelection} />
          : <HeatView recent={recent.data} days={Number(range)} preferences={preferences} selection={selection} onSelect={setSelection} />}
      </div>
      {!wide && shape !== 'is-expanded' && <Splitter pane={pane} onResize={onResize} />}
      {!wide && <ComparePane projectId={project.id} selection={selection} sinceLastLook={start === 'seen' && project.seen.at !== null} refresh={refresh}
        layout={preferences.layout} onLayout={layout => onPreference({ layout })} cutLater={selection?.origin.kind === 'start' && (removed.data?.[selection.path] ?? 0) > 0} expanded={expanded} onExpand={() => setExpanded(!expanded)} onClose={close} openKey={openKey} onPin={onPin} onOpened={() => selection && onOpened(selection.path, opened)} />}
    </div>
  </main>;
}
