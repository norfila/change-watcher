import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCheck, GitBranch, Pencil, Pin, RefreshCw, Trash2 } from 'lucide-react';
import { Button, IconButton, Loading, Message } from '../components/Controls.tsx';
import { Cut } from '../components/Cut.tsx';
import { Select } from '../components/Select.tsx';
import { backend } from '../lib/backend.ts';
import { dateTime, number } from '../lib/format.ts';
import type { Change, Overview, Preferences, Project, Since } from '../lib/types.ts';
import { Splitter, paneStyle } from '../components/Splitter.tsx';
import type { Resize } from '../components/Splitter.tsx';
import { needsLook } from '../lib/usePins.ts';
import type { PinCheck } from '../lib/usePins.ts';
import { canMarkAll, isOpened, seenUpTo } from '../lib/seen.ts';
import { openNeighbour, useListKeys } from '../lib/shortcuts.ts';
import { useKept, useKeptScroll } from '../lib/kept.ts';
import { useLoad, type Loaded } from '../lib/useLoad.ts';
import { BranchNote } from './BranchNote.tsx';
import { ChangesView } from './ChangesView.tsx';
import { ComparePane } from './ComparePane.tsx';
import { GraphView } from './GraphView.tsx';
import { MapView } from './MapView.tsx';
import { PinAlerts } from './Pins.tsx';
import type { Draft, PinActions } from './Pins.tsx';
import { RecentView } from './RecentView.tsx';
import { selectChange, selectOnBranch } from './selection.ts';
import type { Selection } from './selection.ts';

/** Lines are counted for this many files at most; every one of them has to be read. */
const FILES_COUNTED = 3000;
const VIEWS = ['changes', 'recent', 'map', 'graph'] as const;
type View = (typeof VIEWS)[number];

interface Props {
  project: Project; preferences: Preferences; sinceLook: Loaded<Overview> | undefined; refresh: number;
  pins: PinCheck[] | undefined; pinActions: PinActions; onPin: (draft: Draft) => void;
  onRefresh: () => void; onStar: (change: Change) => void; onRename: () => void; onRemove: () => void; onPreference: (change: Partial<Preferences>) => void; onResize: Resize;
  onOpened: (path: string, change: Change | undefined) => void; onForget: (path?: string) => void;
  onSeenAll: (overview: Overview) => void; onSeenFile: (overview: Overview, change: Change) => void;
}

export function ProjectPage({ project, preferences, sinceLook, refresh, pins, pinActions, onPin, onRefresh, onStar, onRename, onRemove, onPreference, onResize, onOpened, onForget, onSeenAll, onSeenFile }: Props) {
  const { t } = useTranslation();
  const page = `project ${project.id}`;
  const [view, setView] = useKept<View>(`${page} view`, 'changes');
  const [start, setStart] = useKept(`${page} start`, 'seen');
  const [range, setRange] = useKept(`${page} range`, '14');
  const [branchId, setBranchId] = useKept(`${page} branch`, '');
  // Every view has its own open file, so that going to another one and back finds it again.
  const [pickedIn, setPickedIn] = useKept<Partial<Record<View, Selection | null>>>(`${page} picked`, {});
  const picked = pickedIn[view] ?? null;
  const setSelection = (selection: Selection | null, where: View = view) => setPickedIn(old => ({ ...old, [where]: selection }));
  const [expanded, setExpanded] = useState(false);
  const [filter, setFilter] = useKept(`${page} filter`, '');
  const list = useRef<HTMLDivElement>(null);

  const all = sinceLook?.data;
  // Uncommitted work is what came after the newest commit, so that one has to be known first.
  const onlyOpen = start === 'open', waiting = onlyOpen && !all;
  const since = start === 'seen' ? project.seen : onlyOpen ? seenUpTo(all?.head ?? null) : Number(start);
  const startKey = onlyOpen ? `open ${all?.head}` : start;
  const chosen = useLoad<Overview | null>(async () => start === 'seen' ? null : backend.overview(project.id, since), waiting ? null : `${refresh} ${startKey}`, start, `overview ${project.id}`);
  // Counted after the list is there, because it takes longer.
  const removed = useLoad(() => backend.removedLines(project.id, since), waiting ? null : `${refresh} ${startKey} ${project.seen.at} ${project.seen.commit}`, `${start} ${project.seen.at}`, `removed ${project.id}`);
  const recent = useLoad(() => backend.recent(project.id, Number(range)), `${refresh} ${range}`, range, `recent ${project.id}`);
  const unseen = useMemo(() => new Set(sinceLook?.data?.changes.map(change => change.path)), [sinceLook?.data]);
  const overview = start === 'seen' || waiting ? sinceLook ?? { data: null, error: null, busy: true } : chosen;
  const { data } = overview;
  // If the chosen branch is gone, or the folder is on it by now, the folder is shown again.
  const branches = useLoad(() => backend.branches(project.id), `${refresh}`, project.id, 'branches');
  const branch = branches.data?.find(({ id }) => id === branchId);
  const work = useLoad(async () => branch ? backend.branchWork(project.id, branch.id) : null, `${refresh} ${branch?.id}`, `${branch?.id}`, `branch ${project.id}`);
  const here = data?.branch ?? 'HEAD';
  const onBranch = (path: string) => { const change = work.data?.changes.find(change => change.path === path); return branch && work.data && change ? selectOnBranch(change, branch.name, here, work.data) : null; };
  // The branch may have new commits since the file was picked.
  const selection = picked?.origin.kind === 'branch' ? onBranch(picked.path) : picked;
  const sinceSeen = view === 'changes' && start === 'seen' && !branch;
  // Works in every view and always marks everything since the last look. That can be more than the list shows, so the button says how much.
  const canMark = !branch && !!all && canMarkAll(all);
  const unmarked = all?.changes.length ?? 0;
  // Also when it was marked from the menu in the sidebar: the open file is not new any more.
  const seenAt = useRef(project.seen.at);
  useLayoutEffect(() => {
    const before = seenAt.current ?? 0;
    seenAt.current = project.seen.at;
    // Not when it was undone; a file opened since then stays.
    if ((project.seen.at ?? 0) <= before) return;
    if (start === 'seen' && !branch) setSelection(null, 'changes');
    if (sinceSeen) setExpanded(false);
  }, [project.seen.at]);
  const showStart = (value: string) => { setStart(value); setSelection(null); };
  const close = () => { setSelection(null); setExpanded(false); };
  function showBranch(id: string) { setBranchId(id); setView('changes'); setFilter(''); setSelection(null, 'changes'); setExpanded(false); }
  useListKeys({ list: () => list.current, selected: selection !== null, onClose: close });
  /** Goes on to the next file before the open one leaves the list. */
  function leave(path: string, mark: () => void) {
    if (selection?.path === path && !openNeighbour(list.current)) { close(); list.current?.focus(); }
    mark();
  }
  // Exactly what opens with a click, so that the list has the numbers of the comparison.
  const seen = useMemo(() => onlyOpen ? { ...project.seen, unread: {} } : project.seen, [project.seen, onlyOpen]);
  const [sides, sidesKey] = useMemo(() => {
    if (branch) {
      const sides = (work.data?.changes ?? []).slice(0, FILES_COUNTED).map(({ path, oldPath }): Since => ({ path, oldPath, base: work.data!.base, to: work.data!.tip }));
      return [sides, JSON.stringify(sides)];
    }
    const files = (data?.changes ?? []).slice(0, FILES_COUNTED).map(change => ({ change, selected: selectChange(change, seen) }));
    const sides = files.map(({ change, selected }): Since => ({ path: change.path, oldPath: selected.oldPath, base: selected.origin.kind === 'start' ? selected.origin.base : null, to: null }));
    return [sides, JSON.stringify([sides, files.map(({ change }) => change.fingerprint)])];
  }, [data, seen, branch, work.data]);
  const counts = useLoad(async () => sides.length ? backend.lineCounts(project.id, sides) : {}, sidesKey, `${start} ${branch?.id}`, `counts ${project.id}`);
  // The map takes the longest, but only new commits change it, and commits that get too old for it.
  // It is read ahead as soon as the list is complete, so that it is there when someone goes to it.
  const listed = !!data && !counts.busy && !removed.busy;
  const commits = sinceLook?.data ? `${sinceLook.data.head} ${Math.floor(Date.now() / 3_600_000)}` : sinceLook?.error ? `${sinceLook.error} ${refresh}` : null;
  const churn = useLoad(() => backend.churn(project.id, Number(range)), commits !== null && (view === 'map' || listed) ? `${range} ${commits}` : null, range, `churn ${project.id}`, refresh);
  // Something to note down once the open file has been on the screen for a moment.
  const opened = sinceSeen && selection?.origin.kind === 'start' ? data?.changes.find(change => change.path === selection.path) : undefined;
  const skipped = sinceSeen && selection ? project.seen.unread[selection.path] : undefined;
  const openKey = (opened && !isOpened(project.seen, opened)) || (skipped && !skipped.opened) ? `${selection?.path} ${opened?.fingerprint}` : null;
  const lastDays = (count: number) => ({ value: String(count), label: t('start.days', { count }) });
  // Without a file to choose there is nothing to say beside the list either.
  const idle = view === 'changes' && !branch && !selection && (!!overview.error || (!!data && !data.changes.length && !(sinceSeen && Object.keys(project.seen.unread).length)));
  const wide = idle || ((view === 'map' || view === 'graph') && !selection);
  const shape = wide ? 'is-wide' : selection && expanded ? 'is-expanded' : preferences.layout === 'split' ? 'is-split' : '';

  const pane = preferences.layout === 'split' ? 'split' : 'list';
  const there = branch ? !!work.data : view === 'changes' ? !!data : view === 'recent' ? !!recent.data : view === 'map' ? !!churn.data : true;
  useKeptScroll(`${page} ${view} ${branch?.id ?? ''} place`, list, there);
  // The open file may come from elsewhere, such as the news; it should be in sight.
  useEffect(() => { if (there) list.current?.querySelector('.row-main[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [view, there]);

  return <main className="page" tabIndex={-1} data-project={project.id} data-branch={branch?.name}>
    <header className="page-head">
      <div className="page-title">
        <div className="page-name"><h1 title={project.name}><Cut text={project.name} end={10} /></h1><IconButton label={t('rename.title')} onClick={onRename}><Pencil size={14} /></IconButton></div>
        <p className="facts is-place"><span title={project.path}><Cut text={project.path} end={Math.min(28, project.path.split(/[\\/]/).at(-1)!.length + 1)} /></span>
          {data && (branches.data?.length
            ? <Select className="branch-select" label={t('branch.choose')} value={branch?.id ?? ''} onChange={showBranch} leadingIcon={<GitBranch size={13} />} listWidth={280} options={[{ value: '', label: data.branch ?? t('summary.noBranch') },
              ...branches.data.map(({ id, name, remote }) => ({ value: id, label: remote ? t('branch.remote', { name }) : name }))]} />
            : <span><GitBranch size={13} aria-hidden="true" />{data.branch ?? t('summary.noBranch')}</span>)}</p>
      </div>
      <IconButton label={t('pins.title')} onClick={() => onPin({ text: '', path: null })}><Pin size={16} /></IconButton>
      <IconButton label={t('remove.action')} onClick={onRemove}><Trash2 size={16} /></IconButton>
      <IconButton label={t('refresh')} className={overview.busy || (branch && work.busy) ? 'is-busy' : ''} onClick={onRefresh}><RefreshCw size={16} /></IconButton>
      <Button primary disabled={!canMark} title={branch ? t('branch.markAll', { here }) : canMark ? t('markAllHint') : undefined} onClick={() => { if (all) onSeenAll(all); }}><CheckCheck size={16} aria-hidden="true" />
        {branch || !all || (canMark && !unmarked) ? t('markAll') : canMark ? t('markAllCount', { count: unmarked, formatted: number(unmarked) }) : t('allSeen')}</Button>
    </header>
    <nav className="tabs" aria-label={t('tab.label')}>
      {VIEWS.map(name => <button key={name} type="button" aria-current={view === name || undefined} onClick={() => { setView(name); setExpanded(false); if (name !== 'changes') setBranchId(''); }}>{t(`tab.${name}`)}</button>)}
      <span className="tabs-end">{branch
        ? work.data && <span className="facts"><span>{t('summary.files', { count: work.data.changes.length })}</span><span>{t('summary.commits', { count: work.data.commits })}</span></span>
        : view === 'changes'
        ? <><span className="facts">{data && !onlyOpen && <>{start !== 'seen' && <span>{t('summary.files', { count: data.changes.length })}</span>}<span>{t(start === 'seen' ? 'summary.newCommits' : 'summary.commits', { count: data.commits })}</span></>}</span>
          {data && data.uncommitted > 0 && <button type="button" className="open-only" aria-pressed={onlyOpen} title={t(onlyOpen ? 'openOnly.back' : 'openOnly.show')} onClick={() => showStart(onlyOpen ? 'seen' : 'open')}>
            <i className="open-dot" aria-hidden="true" />{t('summary.uncommitted', { count: data.uncommitted, formatted: number(data.uncommitted) })}</button>}
          <Select label={t('start.label')} value={start} onChange={showStart} options={[
            { value: 'seen', label: project.seen.at ? t('start.seen', { date: dateTime(project.seen.at) }) : t('start.never') }, { value: 'open', label: t('start.open') }, lastDays(1), lastDays(7), lastDays(30)]} /></>
        : view !== 'graph' && <Select label={t('recent.range')} value={range} onChange={setRange} options={[7, 14, 30].map(lastDays)} />}</span>
    </nav>
    {pins?.some(needsLook) && <div className="pin-alerts"><PinAlerts {...{ project, ...pinActions }} checks={pins} onOpen={lost => { setView('changes'); setBranchId(''); setSelection(lost, 'changes'); }} /></div>}
    <div className={`columns ${shape} ${idle ? 'is-idle' : ''}`} style={paneStyle(preferences.panes, pane)}>
      <div className="list" ref={list} tabIndex={-1}>
        {branch
          ? work.error ? <Message tone="error">{t(`error.${work.error}`)}</Message>
            : !work.data ? <Loading />
            : <><BranchNote branch={branch.name} here={here} work={work.data} onBack={() => showBranch('')} />
              {/* What was seen or skipped belongs to the folder, not to this branch. */}
              {work.data.changes.length > 0 && <ChangesView key={branch.id} keep={`${page} ${branch.id}`} {...{ project: { ...project, seen: { ...project.seen, unread: {} } }, preferences, selection, onStar, filter }} counts={counts.data} onView={files => onPreference({ files })} overview={work.data} onFilter={setFilter}
                onSelect={({ path }) => setSelection(onBranch(path))} />}</>
          : view === 'changes'
          ? overview.error ? <Message tone="error">{t(`error.${overview.error}`)}</Message>
            : !data ? <Loading />
            : <>{data.startLost && <Message tone="note">{t('startLost')}</Message>}
              <ChangesView key={onlyOpen ? 'open' : 'all'} keep={`${page} ${onlyOpen ? 'open' : 'all'}`} {...{ project: { ...project, seen }, preferences, selection, onStar, filter }} empty={onlyOpen ? t('openOnly.none') : undefined} counts={counts.data} onView={files => onPreference({ files })} overview={data} onFilter={setFilter} onSelect={setSelection}
                onSeen={sinceSeen ? change => leave(change.path, () => onSeenFile(data, change)) : undefined}
                onForget={sinceSeen ? path => path === undefined ? onForget() : leave(path, () => onForget(path)) : undefined} /></>
          : view === 'graph' ? <GraphView projectId={project.id} refresh={refresh} uncommitted={data?.uncommitted ?? 0} lastLook={project.seen.commit} />
          : view === 'map' ? churn.error ? <Message tone="error">{t(`error.${churn.error}`)}</Message>
            : !churn.data ? <Loading />
            : <MapView keep={page} churn={churn.data} {...{ unseen, preferences, selection }} onSelect={setSelection} />
          : recent.error ? <Message tone="error">{t(`error.${recent.error}`)}</Message>
          : !recent.data ? <Loading />
          : <RecentView keep={page} projectId={project.id} recent={recent.data} selection={selection} onSelect={setSelection} />}
      </div>
      {!wide && shape !== 'is-expanded' && <Splitter pane={pane} onResize={onResize} />}
      {!wide && <ComparePane projectId={project.id} selection={selection} startName={view === 'changes' && onlyOpen ? 'compare.committed' : view !== 'map' && start === 'seen' && project.seen.at !== null ? 'compare.seen' : 'compare.start'} refresh={refresh}
        layout={preferences.layout} onLayout={layout => onPreference({ layout })} commitNames={preferences.commitNames} onCommitNames={commitNames => onPreference({ commitNames })} life={preferences.fileLife} onLife={fileLife => onPreference({ fileLife })} cutLater={view !== 'map' && selection?.origin.kind === 'start' && (removed.data?.[selection.path] ?? 0) > 0} expanded={expanded} onExpand={() => setExpanded(!expanded)} onClose={close} openKey={openKey} onPin={onPin} onOpened={() => selection && onOpened(selection.path, opened)} />}
    </div>
  </main>;
}
