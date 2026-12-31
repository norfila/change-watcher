import { useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, FileText, RefreshCw, SlidersHorizontal, Star } from 'lucide-react';
import { Button, IconButton, Message } from '../components/Controls.tsx';
import { Splitter, paneStyle } from '../components/Splitter.tsx';
import type { Resize } from '../components/Splitter.tsx';
import { FileName, StatusLetter, StatusTag } from '../components/FileName.tsx';
import { dateTime, dayTitle, number, splitPath, time } from '../lib/format.ts';
import { useKept, useKeptScroll } from '../lib/kept.ts';
import { shortSubject, storiesOf } from '../lib/news.ts';
import type { Entry, Story } from '../lib/news.ts';
import { useStops } from '../lib/shortcuts.ts';
import type { Change, Commit, Moment, Overview, Preferences, Project } from '../lib/types.ts';
import { ACTIVITY_DAYS } from '../lib/useActivity.ts';
import type { Loaded } from '../lib/useLoad.ts';
import type { ProjectNews, Report } from '../lib/useNews.ts';
import type { PinCheck } from '../lib/usePins.ts';
import { isWatched } from '../lib/watched.ts';
import { CommitDialog } from './CommitDialog.tsx';
import { DayView } from './DayView.tsx';
import { PinAlerts } from './Pins.tsx';
import type { PinActions } from './Pins.tsx';
import { selectChange } from './selection.ts';
import type { Selection } from './selection.ts';
import './news.css';

const STORIES_AT_ONCE = 30;
const SUBJECTS_SHOWN = 4;
const ENTRIES_SHOWN = 3;
const FILES_SHOWN = 6;

/** Where a project opens: with one file, or with the files of one area. */
export interface Target { selection?: Selection; filter?: string }
type Open = (id: string, target?: Target) => void;

interface Props {
  /** Without those that are hidden here. */
  projects: Project[]; hidden: number; overviews: Record<string, Loaded<Overview>>; news: Record<string, Loaded<ProjectNews>>; preferences: Preferences;
  /** All commits of the last days, seen or not. */
  activity: Record<string, Moment[]>;
  /** When the projects were read last, in seconds. */
  readAt: number;
  pins: Record<string, PinCheck[]>; pinActions: PinActions;
  onOpen: Open; onChoose: () => void; onRefresh: () => void; onResize: Resize;
}
/** The first `limit` items; one more is not worth a button. */
const first = <T,>(list: T[], limit: number, all = false) => all || list.length <= limit + 1 ? list : list.slice(0, limit);

interface Item { project: Project; story: Story; reports: Report[]; watched: Change[] }
interface Uncommitted { project: Project; changes: Change[]; reports: Report[] }

export function HomePage({ projects, hidden, overviews, news, activity, preferences, readAt, pins, pinActions, onOpen, onChoose, onRefresh, onResize }: Props) {
  const { t } = useTranslation();
  const page = useRef<HTMLElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useKept('news limit', STORIES_AT_ONCE);

  const { items, open, quiet, busy, commits, cut } = useMemo(() => {
    const items: Item[] = [], open: Uncommitted[] = [], quiet: Project[] = [];
    let busy = 0, commits = 0, cut = false;
    for (const project of projects) {
      const overview = overviews[project.id], read = news[project.id];
      if (overview?.error || read?.error) continue;
      if (!overview?.data || !read?.data) { busy += 1; continue; }
      const { changes } = overview.data;
      const watched = changes.filter(change => isWatched(change, project, preferences));
      const stories = storiesOf(project.id, read.data.commits, project.seen, overview.data);
      const uncommitted = changes.filter(change => change.uncommitted);
      // A report belongs to the newest story that changed it.
      const place = (report: Report) => stories.find(story => story.files.includes(report.change.path));
      const reports = read.data.reports.filter(({ change }) => changes.some(({ path }) => path === change.path));
      for (const story of stories) items.push({ project, story, reports: reports.filter(report => place(report) === story), watched: watched.filter(change => story.files.includes(change.path)) });
      if (uncommitted.length) open.push({ project, changes: uncommitted, reports: reports.filter(report => !place(report)) });
      if (!stories.length && !changes.length) quiet.push(project);
      commits += stories.reduce((sum, story) => sum + story.commits.length, 0);
      cut ||= read.data.cut;
    }
    items.sort((a, b) => b.story.day - a.story.day || b.story.to - a.story.to);
    return { items, open, quiet, busy, commits, cut };
  }, [projects, overviews, news, preferences]);
  const lanes = useMemo(() => projects.map(({ id, name }) => ({ projectId: id, name, commits: activity[id] ?? [] })), [projects, activity]);
  const broken = projects.flatMap(project => { const error = overviews[project.id]?.error ?? news[project.id]?.error; return error ? [{ project, error }] : []; });

  useStops(page);
  useKeptScroll('news place', box, busy === 0);

  const days = [...Map.groupBy(items.slice(0, limit), item => item.story.day)];
  const active = new Set(items.map(item => item.project.id)).size;
  return <main className="page" tabIndex={-1} ref={page}>
    <header className="page-head">
      <div className="page-title"><h1>{t('news.title')}</h1>
        <p className="facts">{commits > 0 && <span>{t('news.commits', { count: commits, formatted: number(commits), projects: t('news.projects', { count: active }) })}</span>}<span>{t('news.readAt', { time: time(readAt) })}</span>{hidden > 0 && <button type="button" className="link" onClick={onChoose}>{t('news.hidden', { count: hidden })}</button>}</p></div>
      <IconButton label={t('newsChoice.title')} onClick={onChoose}><SlidersHorizontal size={16} /></IconButton>
      <IconButton label={t('refresh')} className={Object.values(overviews).some(o => o.busy) ? 'is-busy' : ''} onClick={onRefresh}><RefreshCw size={16} /></IconButton>
    </header>
    <div className="news" ref={box} style={paneStyle(preferences.panes, 'watched')}>
      <div className="feed">
        {projects.map(project => <PinAlerts key={project.id} {...{ project, ...pinActions }} checks={pins[project.id]} named onOpen={selection => onOpen(project.id, { selection })} />)}
        {broken.map(({ project, error }) => <Message key={project.id} tone="error"><strong>{project.name}:</strong> {t(`error.${error}`)}</Message>)}
        <DayView lanes={lanes} trend={ACTIVITY_DAYS} note={t('day.all')} onOpen={onOpen} />
        {busy > 0 && <Message>{t('news.loading', { count: busy })}</Message>}
        {!projects.length && <div className="feed-none"><p>{t('news.allHidden')}</p><Button primary onClick={onChoose}>{t('newsChoice.title')}</Button></div>}
        {open.length > 0 && <section><h2 className="feed-day">{t('news.uncommitted')}</h2><div className="open-work">{open.map(entry => <OpenWork key={entry.project.id} {...entry} onOpen={onOpen} />)}</div></section>}
        {days.map(([day, list]) => <section key={day}><h2 className="feed-day">{dayTitle(list[0].story.to)}</h2>{list.map(item => <StoryCard key={item.story.key} {...item} onOpen={onOpen} />)}</section>)}
        {items.length > limit && <Button onClick={() => setLimit(limit + STORIES_AT_ONCE)}>{t('showMore', { count: Math.min(STORIES_AT_ONCE, items.length - limit) })}</Button>}
        {cut && <Message tone="note">{t('news.cut')}</Message>}
        {quiet.length > 0 && <p className="feed-quiet">{t('news.quiet')} {quiet.map(project => <button key={project.id} type="button" className="link" onClick={() => onOpen(project.id)}>{project.name}</button>)}</p>}
      </div>
      <Splitter pane="watched" after onResize={onResize} />
      <WatchedFiles {...{ projects, overviews, preferences, onOpen }} />
    </div>
  </main>;
}

/** One kind of content in a story. */
const Part = ({ label, children }: { label?: ReactNode; children: ReactNode }) =>
  <section className="part">{label && <div className="part-label">{label}</div>}<div className="part-body">{children}</div></section>;

function StoryCard({ project, story, reports, watched, onOpen }: Item & { onOpen: Open }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const [allFiles, setAllFiles] = useState(false);
  const [details, setDetails] = useState<Commit | null>(null);
  const from = time(story.from), to = time(story.to);
  const shown = first(story.commits, SUBJECTS_SHOWN, all);
  const files = first(watched, FILES_SHOWN, allFiles);
  return <article className="story" data-project={project.id}>
    <button type="button" className="story-head" data-stop onClick={() => onOpen(project.id, { filter: story.area ?? '' })}>
      <span className="story-title">{project.name}{story.area !== null && <span className="story-area">{story.area || t('recent.topFolder')}</span>}</span>
      <span className="story-time">{from === to ? to : `${from} – ${to}`}</span>
      <span className="facts"><span>{t('summary.commits', { count: story.commits.length })}</span><span>{t('news.files', { count: story.files.length })}</span>
        {story.helpers.length > 0 && <span>{t('recent.with', { names: story.helpers.join(', ') })}</span>}</span>
    </button>
    <Part>
      <ul className="subjects">{shown.map(commit => <li key={commit.id}><button type="button" className="subject" title={commit.subject} onClick={() => setDetails(commit)}>{shortSubject(commit.subject, story.area ?? project.name)}</button></li>)}</ul>
      {story.commits.length > shown.length && <button type="button" className="link" onClick={() => setAll(true)}>{t('showMore', { count: story.commits.length - shown.length })}</button>}
    </Part>
    {watched.length > 0 && <Part>
      <ul className="part-files">{files.map(change => <li key={change.path} className="row"><button type="button" className="row-main" onClick={() => onOpen(project.id, { selection: selectChange(change, project.seen) })}>
        <Star size={13} aria-hidden="true" /><FileName path={change.path} /><StatusTag {...change} /><StatusLetter {...change} /></button></li>)}</ul>
      {watched.length > files.length && <button type="button" className="link" onClick={() => setAllFiles(true)}>{t('showMore', { count: watched.length - files.length })}</button>}
    </Part>}
    {reports.map(report => <ReportText key={report.change.path} {...{ project, report, onOpen }} />)}
    {details && <CommitDialog projectId={project.id} commit={details.id} subject={details.subject} onClose={() => setDetails(null)} />}
  </article>;
}

function OpenWork({ project, changes, reports, onOpen }: Uncommitted & { onOpen: Open }) {
  const { t } = useTranslation();
  return <article className="story is-open" data-project={project.id}>
    <button type="button" className="story-head" data-stop onClick={() => onOpen(project.id)}>
      <span className="story-title">{project.name}</span><span className="facts"><span>{t('news.files', { count: changes.length })}</span></span>
      <span className="story-files">{listOf(changes.map(change => shortPath(change.path)))}</span>
    </button>
    {reports.map(report => <ReportText key={report.change.path} {...{ project, report, onOpen }} />)}
  </article>;
}

const NAMES_SHOWN = 3;
/** The folder tells apart what often has the same name, such as SKILL.md. */
const shortPath = (path: string) => { const parts = path.split('/'); return parts.length > 2 ? `…/${parts.slice(-2).join('/')}` : path; };
const listOf = (names: string[]) => names.slice(0, NAMES_SHOWN).join(', ') + (names.length > NAMES_SHOWN ? ` +${names.length - NAMES_SHOWN}` : '');

function ReportText({ project, report: { change, entries }, onOpen }: { project: Project; report: Report; onOpen: Open }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const shown = first(entries, ENTRIES_SHOWN, all);
  const name = <button type="button" className="report-head" title={change.path} data-path={change.path} onClick={() => onOpen(project.id, { selection: selectChange(change, project.seen) })}><FileText size={13} aria-hidden="true" />{t(entries.length ? 'news.report' : 'news.reportChanged', { name: splitPath(change.path).name })}</button>;
  return <Part label={name}>
    {shown.map((entry, index) => <EntryText key={`${index} ${entry.heading}`} entry={entry} />)}
    {entries.length > shown.length && <button type="button" className="link" onClick={() => setAll(true)}>{t('showMore', { count: entries.length - shown.length })}</button>}
  </Part>;
}

function EntryText({ entry }: { entry: Entry }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return <div className="entry">
    <button type="button" className="entry-head" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight size={13} aria-hidden="true" />
      <span className="entry-text"><span className="entry-title">{entry.heading || t('news.noHeading')}</span>{!open && <span className="entry-start">{entry.text.join(' ')}</span>}</span></button>
    {open && <div className="entry-body">{entry.text.map((line, index) => <p key={index}>{line}</p>)}</div>}
  </div>;
}

function WatchedFiles({ projects, overviews, preferences, onOpen }: Pick<Props, 'projects' | 'overviews' | 'preferences' | 'onOpen'>) {
  const { t } = useTranslation();
  const list = projects.flatMap(project => {
    const { changes } = overviews[project.id]?.data ?? {};
    if (!changes) return [];
    const files = changes.filter(change => isWatched(change, project, preferences)).toSorted((a, b) => b.commits - a.commits || a.path.localeCompare(b.path));
    return [{ project, files, skipped: Object.values(project.seen.unread).filter(entry => !entry.opened).length }];
  });
  const shown = list.filter(({ files, skipped }) => files.length || skipped);
  return <aside className="watched" aria-label={t('group.watched')}>
    <h2>{t('group.watched')}</h2>
    {!shown.length && <Message>{t('news.nothingWatched')}</Message>}
    {shown.map(({ project, files, skipped }) => <section key={project.id} data-project={project.id}>
      <h3>{project.name}</h3>
      <p className="facts"><span>{project.seen.at ? t('start.seen', { date: dateTime(project.seen.at) }) : t('start.never')}</span>{skipped > 0 && <span>{t('summary.unread', { count: skipped })}</span>}</p>
      <ul>{first(files, FILES_SHOWN).map(change => <li key={change.path} className="row"><button type="button" className="row-main" data-stop onClick={() => onOpen(project.id, { selection: selectChange(change, project.seen) })}>
        <FileName path={change.path} /><StatusTag {...change} /><StatusLetter {...change} /></button></li>)}</ul>
      {files.length > first(files, FILES_SHOWN).length && <button type="button" className="link" onClick={() => onOpen(project.id)}>{t('showMore', { count: files.length - FILES_SHOWN })}</button>}
    </section>)}
  </aside>;
}
