import { useEffect, useMemo, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronRight, ChevronsDownUp, ChevronsUpDown, FolderTree, List, Search, Star } from 'lucide-react';
import { Button, IconButton, Message, Segmented } from '../components/Controls.tsx';
import { FileName, StatusLetter, StatusTag, nameClass } from '../components/FileName.tsx';
import { LineCounts } from '../components/LineCounts.tsx';
import { byPath, dateTime, number, splitPath } from '../lib/format.ts';
import { useKept } from '../lib/kept.ts';
import { isOpened } from '../lib/seen.ts';
import { foldersOf, treeRows } from '../lib/tree.ts';
import type { Change, FileView, LineCount, Overview, Preferences, Project, Unread } from '../lib/types.ts';
import { groupOf, isStarred, isWatched } from '../lib/watched.ts';
import type { Group } from '../lib/watched.ts';
import { selectChange, selectUnread } from './selection.ts';
import type { Select, Selection } from './selection.ts';

const ROWS_AT_ONCE = 200;
/** Up to this many files, all folders start open. */
const FEW_FILES = 50;
type Section = Group | 'unread';

/** How many characters the longest number needs. A column with nothing but hidden zeros needs no room. */
function columnsFor(counts: Record<string, LineCount> | null, hideZeros: boolean) {
  const room = (side: keyof LineCount) => {
    const most = Object.values(counts ?? {}).reduce((max, lines) => Math.max(max, lines[side]), 0);
    return most || !hideZeros ? number(most).length + 1 : 0;
  };
  return { '--added-room': room('added'), '--removed-room': room('removed') } as CSSProperties;
}

interface Props {
  /** The name under which the folding is remembered. */
  keep: string;
  project: Project; preferences: Preferences; overview: Pick<Overview, 'changes'>; selection: Selection | null;
  /** What the comparison of a file shows as added and removed; `null` until it is counted. */
  counts: Record<string, LineCount> | null;
  onView: (view: FileView) => void;
  filter: string; onFilter: (text: string) => void;
  onSelect: Select; onStar: (change: Change) => void;
  /** Both are missing when a fixed number of days is shown, because ticking off has no effect there. */
  onSeen?: (change: Change) => void;
  onForget?: (path?: string) => void;
  /** Said instead of "nothing new" when there are no files. */
  empty?: string;
}

export function ChangesView(given: Props) {
  const { t } = useTranslation();
  const { keep, project, preferences, overview, selection, filter, onFilter, onForget, onView, counts, empty = t('nothingNew') } = given;
  const columns = useMemo(() => columnsFor(counts, preferences.hideZeros), [counts, preferences.hideZeros]);
  const props = { ...given, columns };
  const byFolder = preferences.files === 'tree';
  const [folded, setFolded] = useKept<Record<string, boolean>>(`${keep} folded`, { routine: true, unread: true });
  const [limits, setLimits] = useKept<Partial<Record<Section, number>>>(`${keep} limits`, {});
  const wanted = filter.trim().toLowerCase();
  // A filter shows its hits in every group too, with its own folding.
  const foldKey = (name: Section) => wanted ? `filtered ${name}` : name;
  const isFolded = (name: Section) => folded[foldKey(name)] ?? false;
  const matching = (path: string) => path.toLowerCase().includes(wanted);

  // Folders with watched files start open; the others only say how many files they hold.
  const [startOpen] = useState(() => {
    const { changes } = overview;
    const watched = changes.filter(change => isWatched(change, project, preferences));
    return new Set((changes.length <= FEW_FILES ? changes : watched).flatMap(change => foldersOf(change.path)));
  });
  const [folders, setFolders] = useKept<Record<string, boolean>>(`${keep} folders`, {});
  // A filter shows its hits in every folder and has its own folding.
  const folderKey = (path: string) => wanted ? `filtered ${path}` : path;
  const isOpen = (path: string) => folders[folderKey(path)] ?? (wanted !== '' || startOpen.has(path));
  const setOpen = (paths: string[], open: boolean) => setFolders(old => ({ ...old, ...Object.fromEntries(paths.map(path => [folderKey(path), open])) }));
  // The open file may come from elsewhere, such as the news; it should be in sight, and its folder should not close behind it.
  const openPath = selection?.path;
  useEffect(() => {
    if (openPath) setFolders(old => ({ ...Object.fromEntries(foldersOf(openPath).map(path => [path, true])), ...old }));
  }, [openPath]);

  const groups: Record<Group, Change[]> = { watched: [], deleted: [], other: [], routine: [] };
  for (const change of overview.changes) if (matching(change.path)) groups[groupOf(change, project, preferences)].push(change);
  // A skipped file that has changed again is in the list above, compared with the older version.
  const listed = new Set(overview.changes.map(change => change.path));
  const skipped = onForget ? Object.entries(project.seen.unread).filter(([path]) => !listed.has(path) && matching(path)) : [];

  // The list is one stop for the Tab key: the open file, or the first one on the screen.
  const limitOf = (name: Section) => limits[name] ?? ROWS_AT_ONCE;
  const onScreen = (name: Section, paths: string[]) => isFolded(name) ? [] : paths.slice(0, limitOf(name));
  const names = Object.keys(groups) as Group[];
  for (const name of names) groups[name].sort((a, b) => Number(a.brief) - Number(b.brief) || byPath(a, b));
  const matches = names.flatMap(name => groups[name]);
  const tree = byFolder ? treeRows(matches, isOpen) : [];
  const treeShown = tree.slice(0, limitOf('other'));
  const allFolders = byFolder ? [...new Set(matches.flatMap(change => foldersOf(change.path)))] : [];
  const anyOpen = tree.some(row => row.kind === 'folder' && row.open);
  const visible = [...byFolder ? treeShown.flatMap(row => row.kind === 'file' ? row.file.path : []) : names.flatMap(name => onScreen(name, groups[name].map(change => change.path))), ...onScreen('unread', skipped.map(([path]) => path))];
  const tabStop = selection && visible.includes(selection.path) ? selection.path : visible[0];

  const section = (name: Section, count: number, rows: ReactNode, end?: ReactNode) => count > 0 && <section key={name} className={`group is-${name}`}>
    <button type="button" className="group-head" aria-expanded={!isFolded(name)} onClick={() => setFolded({ ...folded, [foldKey(name)]: !isFolded(name) })}>
      <ChevronRight size={14} aria-hidden="true" />{t(`group.${name}`)}<span className="count">{count}</span>
    </button>
    {!isFolded(name) && <><ul>{rows}</ul>
      {count > limitOf(name) && <Button onClick={() => setLimits({ ...limits, [name]: limitOf(name) + ROWS_AT_ONCE })}>{t('showMore', { count: Math.min(ROWS_AT_ONCE, count - limitOf(name)) })}</Button>}{end}</>}
  </section>;

  if (!overview.changes.length && !skipped.length && !wanted) return <Message>{empty}</Message>;
  return <>
    <div className="list-tools"><label className="filter"><Search size={14} aria-hidden="true" /><span className="sr-only">{t('filter')}</span>
      <input type="search" value={filter} placeholder={t('filter')} onChange={event => onFilter(event.target.value)} /></label>
      {byFolder && <IconButton label={t(anyOpen ? 'fileView.fold' : 'fileView.unfold')} disabled={!allFolders.length} onClick={() => setOpen(allFolders, !anyOpen)}>{anyOpen ? <ChevronsDownUp size={16} /> : <ChevronsUpDown size={16} />}</IconButton>}
      <Segmented label={t('fileView.label')} value={preferences.files} onChange={onView} options={[{ value: 'list', label: t('fileView.list'), icon: <List size={16} aria-hidden="true" /> }, { value: 'tree', label: t('fileView.tree'), icon: <FolderTree size={16} aria-hidden="true" /> }]} />
    </div>
    {!overview.changes.length ? <Message>{empty}</Message>
      : !matches.length && !skipped.length && <Message>{t('noMatch')}</Message>}
    {byFolder && <ul className="tree">{treeShown.map((row, index) => row.kind === 'file'
      ? <ChangeRow key={row.file.path} change={row.file} depth={row.depth} tabStop={row.file.path === tabStop} {...props} />
      : <li key={`${row.path}/`}><button type="button" className="folder-row" data-path={row.path} style={indent(row.depth)} data-depth={row.depth} aria-expanded={row.open} title={row.path} tabIndex={!tabStop && index === 0 ? 0 : -1} onClick={() => setOpen([row.path], !row.open)}>
        <ChevronRight size={14} aria-hidden="true" /><span className="name">{row.label}</span><span className="count" title={t('news.files', { count: row.files })}>{row.files}</span></button></li>)}</ul>}
    {tree.length > treeShown.length && <Button onClick={() => setLimits({ ...limits, other: limitOf('other') + ROWS_AT_ONCE })}>{t('showMore', { count: Math.min(ROWS_AT_ONCE, tree.length - treeShown.length) })}</Button>}
    {!byFolder && names.map(name => section(name, groups[name].length,
      groups[name].slice(0, limitOf(name)).map(change => <ChangeRow key={change.path} change={change} tabStop={change.path === tabStop} {...props} />)))}
    {section('unread', skipped.length,
      skipped.slice(0, limitOf('unread')).map(([path, entry]) => <UnreadRow key={path} path={path} entry={entry} tabStop={path === tabStop} {...props} />),
      <Button className="is-quiet" onClick={() => onForget?.()}>{t('unread.clear')}</Button>)}
  </>;
}

const indent = (depth: number) => ({ '--depth': depth }) as CSSProperties;

function ChangeRow({ change, depth, tabStop, project, preferences, selection, counts, columns, onSelect, onStar, onSeen }: { change: Change; depth?: number; tabStop: boolean; columns: CSSProperties } & Props) {
  const { t } = useTranslation();
  const starred = isStarred(change, project.starred);
  const byRule = !starred && isWatched(change, project, preferences);
  const opened = onSeen !== undefined && isOpened(project.seen, change);
  const lines = counts?.[change.path];
  const inTree = depth !== undefined;
  return <li className={`row ${opened ? 'is-opened' : ''}`} style={inTree ? indent(depth) : undefined}>
    <IconButton tabIndex={-1} label={t(starred ? 'unwatch' : byRule ? 'watchedByRule' : 'watch')} className={`star ${starred ? 'is-on' : byRule ? 'is-rule' : ''}`} aria-pressed={starred} onClick={() => onStar(change)}><Star size={14} /></IconButton>
    <button type="button" className={`row-main ${nameClass(change)}`} tabIndex={tabStop ? 0 : -1} data-depth={depth} aria-current={selection?.path === change.path || undefined} onClick={() => onSelect(selectChange(change, project.seen))}>
      <FileName path={change.path} within={inTree ? splitPath(change.path).folder.slice(0, -1) : undefined} />{opened && <span className="sr-only">{t('opened')}</span>}
      <StatusTag {...change} />
      {change.uncommitted && <span className="open-dot" role="img" aria-label={t('news.uncommitted')} title={t('news.uncommitted')} />}
      <span className="times" title={change.commits > 1 ? t('timesHint', { count: change.commits }) : undefined}>{change.commits > 1 && t('times', { count: change.commits })}</span>
      {/* The empty place keeps the columns in line. */}
      {lines && lines.added + lines.removed > 0 ? <LineCounts {...lines} style={columns} /> : counts && <span className="line-counts" style={columns} />}
      <StatusLetter {...change} />
    </button>
    {onSeen && <IconButton tabIndex={-1} label={t('markFile')} className="tick" onClick={() => onSeen(change)}><Check size={15} /></IconButton>}
  </li>;
}

function UnreadRow({ path, entry, tabStop, selection, onSelect, onForget }: { path: string; entry: Unread; tabStop: boolean } & Props) {
  const { t } = useTranslation();
  return <li className={`row ${entry.opened ? 'is-opened' : ''}`}>
    <button type="button" className="row-main" tabIndex={tabStop ? 0 : -1} aria-current={selection?.path === path || undefined} onClick={() => onSelect(selectUnread(path, entry))}>
      <FileName path={path} />{entry.opened && <span className="sr-only">{t('opened')}</span>}
      <span className="times">{dateTime(entry.at)}</span>
    </button>
    <IconButton tabIndex={-1} label={t('unread.forget')} className="tick" onClick={() => onForget?.(path)}><Check size={15} /></IconButton>
  </li>;
}
