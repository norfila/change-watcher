import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckCheck, GitBranch, RefreshCw, Trash2 } from 'lucide-react';
import { Button, IconButton, Message } from '../components/Controls.tsx';
import { Select } from '../components/Select.tsx';
import { backend } from '../lib/backend.ts';
import { dateTime, number } from '../lib/format.ts';
import type { Change, Layout, Overview, Preferences, Project } from '../lib/types.ts';
import { useLoad, type Loaded } from '../lib/useLoad.ts';
import { ChangesView } from './ChangesView.tsx';
import { ComparePane } from './ComparePane.tsx';
import { HeatView } from './HeatView.tsx';
import { RecentView } from './RecentView.tsx';
import type { Selection } from './selection.ts';

const VIEWS = ['changes', 'recent', 'heat'] as const;

interface Props {
  project: Project; preferences: Preferences; sinceLook: Loaded<Overview> | undefined; refresh: number; first: Selection | null;
  onRefresh: () => void; onStar: (path: string) => void; onRemove: () => void; onLayout: (layout: Layout) => void;
  onSeenAll: (overview: Overview) => void; onSeenFile: (overview: Overview, change: Change) => void;
}

export function ProjectPage({ project, preferences, sinceLook, refresh, first, onRefresh, onStar, onRemove, onLayout, onSeenAll, onSeenFile }: Props) {
  const { t } = useTranslation();
  const [view, setView] = useState<(typeof VIEWS)[number]>('changes');
  const [start, setStart] = useState('seen');
  const [range, setRange] = useState('14');
  const [selection, setSelection] = useState<Selection | null>(first);
  const [expanded, setExpanded] = useState(false);
  useEffect(() => { if (first) { setSelection(first); setView('changes'); setStart('seen'); } }, [first]);

  const days = start === 'seen' ? null : Number(start);
  const chosen = useLoad<Overview | null>(async () => days === null ? null : backend.overview(project.id, days), `${refresh} ${start}`, start);
  const recent = useLoad(() => backend.recent(project.id, Number(range)), `${refresh} ${range}`, range);
  const overview = days === null ? sinceLook ?? { data: null, error: null, busy: true } : chosen;
  const { data } = overview;
  // Everything since the last look is marked, so that is what has to be on the screen.
  const canMark = view === 'changes' && days === null;
  const lastDays = (count: number) => ({ value: String(count), label: t('start.days', { count }) });
  const wide = view === 'heat' && !selection;
  const shape = wide ? 'is-wide' : selection && expanded ? 'is-expanded' : preferences.layout === 'split' ? 'is-split' : '';

  return <main className="page">
    <header className="page-head">
      <div className="page-title">
        <h1>{project.name}</h1>
        <p className="facts"><span title={project.path}>{project.path}</span>
          {data && <span><GitBranch size={13} aria-hidden="true" />{data.branch ?? t('summary.noBranch')}</span>}</p>
      </div>
      <IconButton label={t('remove.action')} onClick={onRemove}><Trash2 size={16} /></IconButton>
      <IconButton label={t('refresh')} className={overview.busy ? 'is-busy' : ''} onClick={onRefresh}><RefreshCw size={16} /></IconButton>
      <Button primary disabled={!data || !canMark} title={canMark ? undefined : t('markAllWhere')} onClick={() => data && onSeenAll(data)}><CheckCheck size={16} aria-hidden="true" />{t('markAll')}</Button>
    </header>
    <nav className="tabs" aria-label={t('tab.label')}>
      {VIEWS.map(name => <button key={name} type="button" aria-current={view === name || undefined} onClick={() => { setView(name); setSelection(null); }}>{t(`tab.${name}`)}</button>)}
      <span className="tabs-end">{view === 'changes'
        ? <><span className="facts">{data && <><span>{t('summary.files', { count: data.changes.length, })}</span><span>{t('summary.commits', { count: data.commits })}</span>{data.uncommitted > 0 && <span>{t('summary.uncommitted', { count: data.uncommitted, formatted: number(data.uncommitted) })}</span>}</>}</span>
          <Select label={t('start.label')} value={start} onChange={value => { setStart(value); setSelection(null); }} options={[
            { value: 'seen', label: project.seen.at ? t('start.seen', { date: dateTime(project.seen.at) }) : t('start.never') }, lastDays(1), lastDays(7), lastDays(30)]} /></>
        : <Select label={t('recent.range')} value={range} onChange={setRange} options={[7, 14, 30].map(lastDays)} />}</span>
    </nav>
    <div className={`columns ${shape}`}>
      <div className="list">
        {view === 'changes'
          ? overview.error ? <Message tone="error">{t(`error.${overview.error}`)}</Message>
            : !data ? <Message>{t('loading')}</Message>
            : <>{data.startLost && <Message tone="note">{t('startLost')}</Message>}
              <ChangesView {...{ project, preferences, selection, onStar }} overview={data} onSelect={setSelection} onSeen={days === null ? change => onSeenFile(data, change) : undefined} /></>
          : recent.error ? <Message tone="error">{t(`error.${recent.error}`)}</Message>
          : !recent.data ? <Message>{t('loading')}</Message>
          : view === 'recent' ? <RecentView recent={recent.data} selection={selection} onSelect={setSelection} />
          : <HeatView recent={recent.data} days={Number(range)} preferences={preferences} selection={selection} onSelect={setSelection} />}
      </div>
      {!wide && <ComparePane projectId={project.id} selection={selection} sinceLastLook={start === 'seen' && project.seen.at !== null} refresh={refresh}
        layout={preferences.layout} onLayout={onLayout} expanded={expanded} onExpand={() => setExpanded(!expanded)} onClose={() => { setSelection(null); setExpanded(false); }} />}
    </div>
  </main>;
}
