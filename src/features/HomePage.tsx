import { useTranslation } from 'react-i18next';
import { RefreshCw } from 'lucide-react';
import { Button, IconButton, Message } from '../components/Controls.tsx';
import { FileName, StatusTag } from '../components/FileName.tsx';
import { dateTime, number } from '../lib/format.ts';
import type { Overview, Preferences, Project } from '../lib/types.ts';
import type { Loaded } from '../lib/useLoad.ts';
import { isWatched } from '../lib/watched.ts';
import { selectChange } from './selection.ts';
import type { Selection } from './selection.ts';

const FILES_SHOWN = 6;

export function HomePage({ projects, overviews, preferences, onOpen, onRefresh }: {
  projects: Project[]; overviews: Record<string, Loaded<Overview>>; preferences: Preferences; onOpen: (id: string, selection?: Selection) => void; onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const watched = (project: Project) => (overviews[project.id]?.data?.changes ?? []).filter(c => isWatched(c, project, preferences));
  // What needs a look comes first.
  const weight = (project: Project) => { const data = overviews[project.id]?.data; return watched(project).length ? 2 : data?.changes.length ? 1 : 0; };
  const sorted = projects.toSorted((a, b) => weight(b) - weight(a));
  return <main className="page">
    <header className="page-head"><div className="page-title"><h1>{t('allProjects')}</h1></div>
      <IconButton label={t('refresh')} className={Object.values(overviews).some(o => o.busy) ? 'is-busy' : ''} onClick={onRefresh}><RefreshCw size={16} /></IconButton></header>
    <div className="cards">{sorted.map(project => {
      const { data, error } = overviews[project.id] ?? { data: null, error: null };
      const skipped = Object.values(project.seen.unread).filter(entry => !entry.opened).length;
      const files = watched(project).toSorted((a, b) => b.commits - a.commits);
      return <section key={project.id} className="card">
        <header><h2>{project.name}</h2><Button onClick={() => onOpen(project.id)} aria-label={`${t('home.open')}: ${project.name}`}>{t('home.open')}</Button></header>
        <p className="facts">
          <span>{project.seen.at ? t('start.seen', { date: dateTime(project.seen.at) }) : t('start.never')}</span>
          {data && <><span>{t('summary.files', { count: data.changes.length })}</span><span>{t('summary.commits', { count: data.commits })}</span>
            {data.uncommitted > 0 && <span>{t('summary.uncommitted', { count: data.uncommitted, formatted: number(data.uncommitted) })}</span>}
            {skipped > 0 && <span>{t('summary.unread', { count: skipped })}</span>}</>}
        </p>
        {error ? <Message tone="error">{t(`error.${error}`)}</Message> : !data ? <Message>{t('loading')}</Message>
          : !files.length ? <Message>{t(data.changes.length ? 'home.quiet' : 'nothingNew')}</Message>
          : <ul>{files.slice(0, FILES_SHOWN).map(change => <li key={change.path} className="row"><button type="button" className="row-main"
              onClick={() => onOpen(project.id, selectChange(change, project.seen))}>
              <FileName path={change.path} /><StatusTag status={change.status} undone={change.undone} />{change.commits > 1 && <span className="times">{t('times', { count: change.commits })}</span>}</button></li>)}
            {files.length > FILES_SHOWN && <li><Button onClick={() => onOpen(project.id)}>{t('showMore', { count: files.length - FILES_SHOWN })}</Button></li>}</ul>}
      </section>;
    })}</div>
  </main>;
}
