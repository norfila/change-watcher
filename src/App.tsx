import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FolderPlus, Keyboard, Newspaper, Settings, X } from 'lucide-react';
import { Button, IconButton, Loading, Message } from './components/Controls.tsx';
import { Dialog } from './components/Dialog.tsx';
import { Splitter, paneStyle } from './components/Splitter.tsx';
import type { Pane } from './components/Splitter.tsx';
import { useFileMenu } from './features/FileMenu.tsx';
import { HomePage } from './features/HomePage.tsx';
import type { Target } from './features/HomePage.tsx';
import { KeysDialog } from './features/KeysDialog.tsx';
import { NewsDialog } from './features/NewsDialog.tsx';
import { PinsDialog } from './features/Pins.tsx';
import type { Draft } from './features/Pins.tsx';
import { ProjectList } from './features/ProjectList.tsx';
import { ProjectMenu } from './features/ProjectMenu.tsx';
import { ProjectPage } from './features/ProjectPage.tsx';
import { RenameDialog } from './features/RenameDialog.tsx';
import { SettingsDialog } from './features/SettingsDialog.tsx';
import i18n, { resolveLanguage } from './i18n/index.ts';
import { backend, errorCode } from './lib/backend.ts';
import { number, splitPath } from './lib/format.ts';
import { keep } from './lib/kept.ts';
import { moveTo } from './lib/order.ts';
import { forgetUnread, openedFile, receipt, seenAll, seenFile } from './lib/seen.ts';
import { isTyping, refocus, useShortcuts } from './lib/shortcuts.ts';
import type { Change, Overview, Pin, Project, Seen, State } from './lib/types.ts';
import { useActivity } from './lib/useActivity.ts';
import { useNews } from './lib/useNews.ts';
import { useOverviews } from './lib/useOverviews.ts';
import { samePin, usePins } from './lib/usePins.ts';
import { isWatched, moveStars, starMoves, toggleStar } from './lib/watched.ts';
import type { Move } from './lib/watched.ts';

interface Notice { text: string; error?: boolean; undo?: () => void }
const NOTICE_SHOWN = 10_000;
const none: Project[] = [];
const noPatterns: string[] = [];

export default function App() {
  const { t } = useTranslation();
  const [state, show] = useState<State | null>(null);
  // What is on the screen may be a moment older than the last key press.
  const latest = useRef<State | null>(null);
  const setState = useCallback((next: State) => { latest.current = next; show(next); }, []);
  const [openId, setOpenId] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** Under the pointer or with the focus, a notice stays. */
  const [held, setHeld] = useState(false);
  const [dialog, setDialog] = useState<'settings' | 'news' | 'rename' | 'remove' | 'keys' | null>(null);
  /** The project a dialog or the menu is about; it need not be the open one. */
  const [aboutId, setAboutId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const projects = state?.projects ?? none;
  const overviews = useOverviews(projects, refresh);
  const pins = usePins(projects, refresh, state?.preferences);
  const [draft, setDraft] = useState<Draft | null>(null);
  const project = projects.find(p => p.id === openId), about = projects.find(p => p.id === aboutId);
  const inNews = useMemo(() => projects.filter(p => !p.newsHidden), [projects]);
  const news = useNews(!project, inNews, overviews, state?.preferences.reports ?? noPatterns);
  const activity = useActivity(!project, inNews, refresh);
  const readAt = useMemo(() => Date.now() / 1000, [refresh]);
  const reload = useCallback(() => setRefresh(n => n + 1), []);

  /** Runs changes of the app's own settings one after the other and shows what went wrong, if anything. */
  const queue = useRef({ waiting: 0, last: Promise.resolve() });
  const save = useCallback((change: () => Promise<State>, done?: Notice | null) => {
    const { current } = queue;
    current.waiting += 1;
    current.last = current.last.then(async () => {
      try {
        const next = await change();
        // Later changes are on the screen already, and their own answer is still to come.
        if (current.waiting === 1) setState(next);
        setNotice(old => done !== undefined ? done : old?.error ? null : old);
      } catch (error) {
        setNotice({ text: i18n.t(`error.${errorCode(error)}`), error: true });
        if (latest.current) await backend.loadState().then(setState, () => undefined);
      }
      current.waiting -= 1;
    });
  }, [setState]);

  useEffect(() => save(backend.loadState), [save]);
  useEffect(() => {
    // Agents work while this window is in the background, so look again on return.
    window.addEventListener('focus', reload);
    return () => window.removeEventListener('focus', reload);
  }, [reload]);
  useEffect(() => {
    if (!notice) setHeld(false);
    if (!notice || notice.error || held) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_SHOWN);
    return () => clearTimeout(timer);
  }, [notice, held]);
  useEffect(refocus, [notice, openId, projects.length]);
  // Also with nothing but an error to show.
  const ready = state !== null || notice !== null;
  const { language, theme } = state?.preferences ?? { language: 'system', theme: 'system' };
  useEffect(() => {
    const code = resolveLanguage(language);
    void i18n.changeLanguage(code);
    document.documentElement.lang = code;
  }, [language]);
  // Before that the theme is not known, and the wrong one would show for a moment.
  useEffect(() => { if (ready) document.documentElement.dataset.theme = theme; }, [ready, theme]);
  useEffect(() => { if (ready) void backend.showWindow(); }, [ready]);

  /** The pages one came from. */
  const trail = useRef<(string | null)[]>([]);
  const back = useRef(() => {});
  back.current = () => {
    let id = trail.current.pop();
    while (id === openId || (id && !projects.some(project => project.id === id))) id = trail.current.pop();
    if (id !== undefined) setOpenId(id);
  };
  useEffect(() => {
    // The key on the side of the mouse.
    const press = (event: MouseEvent) => { if (event.button === 3 && !document.querySelector('[role=dialog], [role=menu]')) { event.preventDefault(); back.current(); } };
    window.addEventListener('mouseup', press);
    return () => window.removeEventListener('mouseup', press);
  }, []);
  /** Without a target the page is as it was left. */
  function goTo(id: string | null, target?: Target) {
    if (id !== null && target) {
      const page = `project ${id}`;
      keep(`${page} view`, 'changes'); keep(`${page} start`, 'seen'); keep(`${page} branch`, '');
      keep(`${page} filter`, target.filter ?? ''); keep(`${page} picked`, { changes: target.selection ?? null });
    }
    if (id !== openId) trail.current.push(openId);
    setOpenId(id);
  }

  async function add() {
    try {
      const paths = await backend.pickFolders(t('pickFolder'));
      if (!paths.length) return;
      const { state: next, added, skipped } = await backend.addProjects(paths);
      setState(next);
      if (added.length === 1) goTo(added[0]);
      const list = skipped.map(({ path, code }) => `${path} (${t(`error.${code}`)})`).join('; ');
      setNotice({ text: [added.length && t('added', { count: added.length }), list && t('skipped', { list })].filter(Boolean).join(' '), error: !added.length });
    } catch (error) {
      setNotice({ text: t(`error.${errorCode(error)}`), error: true });
    }
  }

  /** Shows the change at once and saves it afterwards, so that quick key presses build on each other. */
  function setSeen(id: string, change: (seen: Seen) => Seen, text?: string, moves: Move[] = []) {
    const { current } = latest;
    const project = current?.projects.find(p => p.id === id);
    if (!current || !project) return;
    const before = project.seen, seen = change(before), starred = moveStars(project.starred, moves);
    setState({ ...current, projects: current.projects.map(p => p.id === id ? { ...p, seen, starred } : p) });
    const undo = () => setSeen(id, now => ({ ...before, opened: { ...before.opened, ...now.opened } }), undefined, moves.map(({ from, to }) => ({ from: to, to: from })));
    if (text !== undefined) setNotice({ text, undo: () => { setNotice(null); undo(); } });
    save(() => backend.setSeen(id, seen, moves.length ? starred : null));
  }

  /** Works like `setSeen`: shown at once, saved afterwards. */
  function setPins(id: string, change: (pins: Pin[]) => Pin[], text?: string) {
    const { current } = latest;
    const before = current?.projects.find(p => p.id === id)?.pins;
    if (!current || !before) return;
    const pins = change(before);
    setState({ ...current, projects: current.projects.map(p => p.id === id ? { ...p, pins } : p) });
    if (text !== undefined) setNotice({ text, undo: () => { setNotice(null); setPins(id, () => before); } });
    save(() => backend.setPins(id, pins));
  }
  function setNewsHidden(id: string, hidden: boolean, text?: string) {
    const { current } = latest;
    if (!current) return;
    if (text !== undefined) setNotice({ text, undo: () => { setNotice(null); setNewsHidden(id, !hidden); } });
    setState({ ...current, projects: current.projects.map(p => p.id === id ? { ...p, newsHidden: hidden } : p) });
    save(() => backend.setNewsHidden(id, hidden));
  }
  /** Without an order they are sorted by name; the names are compared where they are saved. */
  function arrange(order: string[] | null, text?: string) {
    const { current } = latest;
    if (!current) return;
    const before = current.ownOrder ? current.projects.map(({ id }) => id) : null;
    if (order) setState({ ...current, ownOrder: true, projects: order.flatMap(id => current.projects.find(p => p.id === id) ?? []) });
    if (text !== undefined) setNotice({ text, undo: () => { setNotice(null); arrange(before); } });
    save(() => backend.arrangeProjects(order));
  }
  const move = (id: string, to: number) => { const list = latest.current?.projects ?? none, next = moveTo(list, id, to); if (next !== list) arrange(next.map(({ id }) => id)); };
  function markAll(project: Project, overview: Overview) {
    const watched = (change: Change) => isWatched(change, project, latest.current!.preferences);
    const { files, opened, unread } = receipt(project.seen, overview, watched);
    const text = files ? t('receipt.files', { count: files, opened, name: project.name, formatted: number(files) }) : t('markedAll', { name: project.name });
    setSeen(project.id, seen => seenAll(seen, overview, Math.floor(Date.now() / 1000), watched), unread ? `${text} ${t('receipt.unread', { count: unread })}` : text, starMoves(overview.changes, project.starred));
  }
  const ask = (id: string, dialog: 'rename' | 'remove') => { setAboutId(id); setDialog(dialog); };
  const pin = (id: string, draft: Draft) => { setAboutId(id); setDraft(draft); };
  function setPane(pane: Pane, width: number | null) {
    const { current } = latest;
    if (!current) return;
    const { [pane]: _, ...others } = current.preferences.panes;
    const preferences = { ...current.preferences, panes: width === null ? others : { ...others, [pane]: width } };
    setState({ ...current, preferences });
    save(() => backend.savePreferences(preferences));
  }
  const pinActions = {
    onUnpin: ({ id }: Project, pin: Pin) => setPins(id, pins => pins.filter(p => !samePin(p, pin)), t('pins.unpinned')),
    onMove: ({ id }: Project, pin: Pin, path: string) => setPins(id, pins => [...pins.filter(p => !samePin(p, pin) && !samePin(p, { ...pin, path })), { ...pin, path }], t('pins.moved', { path })),
  };

  useShortcuts((event, target) => {
    if (isTyping(target)) return;
    if (event.key === 'BrowserBack' || (event.altKey && event.key === 'ArrowLeft')) { event.preventDefault(); back.current(); return; }
    if (event.key === '?') { event.preventDefault(); setDialog('keys'); }
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && notice?.undo) { event.preventDefault(); notice.undo(); }
  });

  const failed = (error: unknown) => setNotice({ text: t(`error.${errorCode(error)}`), error: true });
  const fileMenu = useFileMenu(failed);

  if (!state) return <div className="center">{notice ? <Message tone="error">{notice.text}</Message> : <Loading />}</div>;
  return <div className={`app ${state.preferences.colorNames ? 'has-coloured-names' : ''} ${state.preferences.hideZeros ? 'hides-zeros' : ''}`} style={paneStyle(state.preferences.panes, 'sidebar')} onContextMenu={fileMenu.onContextMenu}>
    <aside className="sidebar">
      <button type="button" className="nav" aria-current={!project || undefined} onClick={() => goTo(null)}><Newspaper size={16} aria-hidden="true" /><span>{t('news.title')}</span></button>
      <ProjectList {...{ projects, openId, overviews, pins }} onOpen={goTo} onMove={move} onMenu={(id, x, y) => { setAboutId(id); setMenu({ x, y }); }} />
      <Button onClick={() => void add()}><FolderPlus size={16} aria-hidden="true" />{t('addProject')}</Button>
      <div className="sidebar-end"><Button className="is-quiet" onClick={() => setDialog('settings')}><Settings size={16} aria-hidden="true" />{t('settings')}</Button>
        <IconButton label={t('keys.open')} onClick={() => setDialog('keys')}><Keyboard size={16} /></IconButton></div>
    </aside>
    <Splitter pane="sidebar" onResize={setPane} />
    {project
      ? <ProjectPage key={project.id} project={project} preferences={state.preferences} sinceLook={overviews[project.id]} refresh={refresh} pins={pins[project.id]} pinActions={pinActions} onPin={draft => pin(project.id, draft)} onRefresh={reload}
          onRename={() => ask(project.id, 'rename')} onRemove={() => ask(project.id, 'remove')}
          onResize={setPane}
          onPreference={change => save(() => backend.savePreferences({ ...latest.current!.preferences, ...change }))}
          onStar={change => {
            const before = project.starred, after = toggleStar(change, before), { name } = splitPath(change.path);
            // The row moves to another group, so say where it went.
            save(() => backend.setStarred(project.id, after), { text: t(after.length > before.length ? 'starred' : 'unstarred', { name }), undo: () => save(() => backend.setStarred(project.id, before), null) });
          }}
          onSeenAll={overview => markAll(project, overview)}
          onSeenFile={(overview, change) => setSeen(project.id, seen => seenFile(seen, overview, change), t('markedFile', { name: splitPath(change.path).name }), starMoves([change], project.starred))}
          onOpened={(path, change) => setSeen(project.id, seen => openedFile(seen, path, change))}
          onForget={path => setSeen(project.id, seen => forgetUnread(seen, path), t('unread.forgotten', { name: path === undefined ? t('unread.all') : splitPath(path).name }))} />
      : projects.length
        ? <HomePage projects={inNews} hidden={projects.length - inNews.length} {...{ overviews, news, activity, readAt, pins, pinActions }} preferences={state.preferences} onChoose={() => setDialog('news')} onRefresh={reload} onResize={setPane} onOpen={goTo} />
        : <main className="center"><section className="welcome"><h1>{t('welcome.title')}</h1><p>{t('welcome.text')}</p><Button primary onClick={() => void add()}><FolderPlus size={16} aria-hidden="true" />{t('addProject')}</Button></section></main>}
    <div className="notice-area" aria-live="polite">{notice && <div className={`notice ${notice.error ? 'is-error' : ''}`} onPointerEnter={() => setHeld(true)} onPointerLeave={() => setHeld(false)} onFocus={() => setHeld(true)} onBlur={() => setHeld(false)}>
      <span>{notice.text}</span>{notice.undo && <Button onClick={notice.undo}>{t('undo')}</Button>}<IconButton label={t('close')} onClick={() => setNotice(null)}><X size={14} /></IconButton></div>}</div>
    {fileMenu.menu}
    {menu && about && <ProjectMenu key={`${about.id} ${menu.x} ${menu.y}`} project={about} overview={overviews[about.id]?.data ?? null} first={about === projects[0]} last={about === projects.at(-1)} {...menu} onClose={() => setMenu(null)}
      onFolder={() => { backend.openProject(about.id).catch(failed); }} onSeenAll={overview => markAll(about, overview)} onPins={() => pin(about.id, { text: '', path: null })}
      onNews={hidden => setNewsHidden(about.id, hidden, t(hidden ? 'projectMenu.hidden' : 'projectMenu.shown', { name: about.name }))}
      onMove={by => move(about.id, projects.indexOf(about) + (by > 0 ? 2 : -1))} onSort={state.ownOrder ? () => arrange(null, t('projectMenu.sorted')) : undefined}
      onRename={() => ask(about.id, 'rename')} onRemove={() => ask(about.id, 'remove')} />}
    {dialog === 'settings' && <SettingsDialog preferences={state.preferences} onClose={() => setDialog(null)} onSave={preferences => { setDialog(null); save(() => backend.savePreferences(preferences)); }} />}
    {draft && about && <PinsDialog {...{ draft }} project={about} preferences={state.preferences} checks={pins[about.id]} onClose={() => setDraft(null)} onUnpin={pinActions.onUnpin}
      onPin={pin => setPins(about.id, pins => [...pins, pin], t('pins.pinned'))} />}
    {dialog === 'keys' && <KeysDialog onClose={() => setDialog(null)} />}
    {dialog === 'news' && <NewsDialog projects={projects} onChange={setNewsHidden} onClose={() => setDialog(null)} />}
    {dialog === 'rename' && about && <RenameDialog project={about} onClose={() => setDialog(null)} onSave={name => { setDialog(null); save(() => backend.renameProject(about.id, name)); }} />}
    {dialog === 'remove' && about && <Dialog title={t('remove.title', { name: about.name })} onClose={() => setDialog(null)}>
      <header><h2>{t('remove.title', { name: about.name })}</h2></header><p>{t('remove.text')}</p>
      <footer><Button data-autofocus onClick={() => setDialog(null)}>{t('cancel')}</Button><Button primary onClick={() => { setDialog(null); if (about.id === openId) goTo(null); save(() => backend.removeProject(about.id)); }}>{t('remove.confirm')}</Button></footer>
    </Dialog>}
  </div>;
}
