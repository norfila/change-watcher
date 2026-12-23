import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderPlus, LayoutGrid, Settings, X } from 'lucide-react';
import { Button, IconButton, Message } from './components/Controls.tsx';
import { Dialog } from './components/Dialog.tsx';
import { HomePage } from './features/HomePage.tsx';
import { ProjectPage } from './features/ProjectPage.tsx';
import { SettingsDialog } from './features/SettingsDialog.tsx';
import type { Selection } from './features/selection.ts';
import i18n, { resolveLanguage } from './i18n/index.ts';
import { backend, errorCode } from './lib/backend.ts';
import { number, splitPath } from './lib/format.ts';
import { seenAll, seenFile } from './lib/seen.ts';
import type { Project, Seen, State } from './lib/types.ts';
import { useOverviews } from './lib/useOverviews.ts';

interface Notice { text: string; error?: boolean; undo?: () => void }
const none: Project[] = [];

export default function App() {
  const { t } = useTranslation();
  const [state, setState] = useState<State | null>(null);
  const [open, setOpen] = useState<{ id: string | null; first: Selection | null }>({ id: null, first: null });
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dialog, setDialog] = useState<'settings' | 'remove' | null>(null);
  const projects = state?.projects ?? none;
  const overviews = useOverviews(projects, refresh);
  const project = projects.find(p => p.id === open.id);
  const reload = useCallback(() => setRefresh(n => n + 1), []);

  /** Runs a change of the app's own settings and shows what went wrong, if anything. */
  const save = useCallback(async (change: Promise<State>, done?: Notice) => {
    try {
      setState(await change);
      setNotice(done ?? null);
    } catch (error) {
      setNotice({ text: i18n.t(`error.${errorCode(error)}`), error: true });
    }
  }, []);

  useEffect(() => { void save(backend.loadState()); }, [save]);
  useEffect(() => {
    // Agents work while this window is in the background, so look again on return.
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);
  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = setTimeout(() => setNotice(null), 10_000);
    return () => clearTimeout(timer);
  }, [notice]);
  const { language, theme } = state?.preferences ?? { language: 'system', theme: 'system' };
  useEffect(() => {
    const code = resolveLanguage(language);
    void i18n.changeLanguage(code);
    document.documentElement.lang = code;
    document.documentElement.dataset.theme = theme;
  }, [language, theme]);

  async function add() {
    try {
      const paths = await backend.pickFolders(t('pickFolder'));
      if (!paths.length) return;
      const { state: next, added, skipped } = await backend.addProjects(paths);
      setState(next);
      if (added.length === 1) setOpen({ id: added[0], first: null });
      const list = skipped.map(({ path, code }) => `${path} (${t(`error.${code}`)})`).join('; ');
      setNotice({ text: [added.length && t('added', { count: added.length }), list && t('skipped', { list })].filter(Boolean).join(' '), error: !added.length });
    } catch (error) {
      setNotice({ text: t(`error.${errorCode(error)}`), error: true });
    }
  }

  const setSeen = (target: Project, seen: Seen, text: string) =>
    void save(backend.setSeen(target.id, seen), { text, undo: () => void save(backend.setSeen(target.id, target.seen)) });

  if (!state) return <div className="center">{notice ? <Message tone="error">{notice.text}</Message> : <Message>{t('loading')}</Message>}</div>;
  return <div className="app">
    <aside className="sidebar">
      <nav aria-label={t('projects')}>
        <button type="button" className="nav" aria-current={!project || undefined} onClick={() => setOpen({ id: null, first: null })}><LayoutGrid size={16} aria-hidden="true" /><span>{t('allProjects')}</span></button>
        <h2>{t('projects')}</h2>
        {projects.map(p => {
          const overview = overviews[p.id];
          return <button key={p.id} type="button" className="nav" title={p.path} aria-current={p.id === open.id || undefined} onClick={() => setOpen({ id: p.id, first: null })}>
            <span>{p.name}</span>{overview?.error ? <span className="badge is-error">!</span> : !!overview?.data?.changes.length && <span className="badge">{number(overview.data.changes.length)}</span>}
          </button>;
        })}
      </nav>
      <Button onClick={() => void add()}><FolderPlus size={16} aria-hidden="true" />{t('addProject')}</Button>
      <Button className="is-quiet" onClick={() => setDialog('settings')}><Settings size={16} aria-hidden="true" />{t('settings')}</Button>
    </aside>
    {project
      ? <ProjectPage key={project.id} project={project} preferences={state.preferences} sinceLook={overviews[project.id]} refresh={refresh} first={open.first} onRefresh={reload}
          onRemove={() => setDialog('remove')}
          onLayout={layout => void save(backend.savePreferences({ ...state.preferences, layout }))}
          onStar={path => void save(backend.setStarred(project.id, project.starred.includes(path) ? project.starred.filter(p => p !== path) : [...project.starred, path]))}
          onSeenAll={overview => setSeen(project, seenAll(project.seen, overview, Math.floor(Date.now() / 1000)), t('markedAll', { name: project.name }))}
          onSeenFile={(overview, change) => setSeen(project, seenFile(project.seen, overview, change), t('markedFile', { name: splitPath(change.path).name }))} />
      : projects.length
        ? <HomePage projects={projects} overviews={overviews} preferences={state.preferences} onRefresh={reload} onOpen={(id, first = undefined) => setOpen({ id, first: first ?? null })} />
        : <main className="center"><section className="welcome"><h1>{t('welcome.title')}</h1><p>{t('welcome.text')}</p><Button primary onClick={() => void add()}><FolderPlus size={16} aria-hidden="true" />{t('addProject')}</Button></section></main>}
    <div className="notice-area" aria-live="polite">{notice && <div className={`notice ${notice.error ? 'is-error' : ''}`}>
      <span>{notice.text}</span>{notice.undo && <Button onClick={notice.undo}>{t('undo')}</Button>}<IconButton label={t('close')} onClick={() => setNotice(null)}><X size={14} /></IconButton></div>}</div>
    {dialog === 'settings' && <SettingsDialog preferences={state.preferences} onClose={() => setDialog(null)} onSave={preferences => { setDialog(null); void save(backend.savePreferences(preferences)); }} />}
    {dialog === 'remove' && project && <Dialog title={t('remove.title', { name: project.name })} onClose={() => setDialog(null)}>
      <header><h2>{t('remove.title', { name: project.name })}</h2></header><p>{t('remove.text')}</p>
      <footer><Button data-autofocus onClick={() => setDialog(null)}>{t('cancel')}</Button><Button primary onClick={() => { setDialog(null); setOpen({ id: null, first: null }); void save(backend.removeProject(project.id)); }}>{t('remove.confirm')}</Button></footer>
    </Dialog>}
  </div>;
}
