import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronRight, Search, Star } from 'lucide-react';
import { Button, IconButton, Message } from '../components/Controls.tsx';
import { FileName, StatusTag } from '../components/FileName.tsx';
import { matchesAny } from '../lib/patterns.ts';
import type { Change, Overview, Preferences, Project } from '../lib/types.ts';
import type { Select, Selection } from './selection.ts';

const ROWS_AT_ONCE = 200;
type Group = 'watched' | 'deleted' | 'other' | 'routine';

/** A star always counts; a pattern does not if the file is routine, such as a rule in a trash folder. */
export const isWatched = (path: string, project: Project, preferences: Preferences) =>
  project.starred.includes(path) || (matchesAny(preferences.watched, path) && !matchesAny(preferences.routine, path));

function groupOf(change: Change, project: Project, preferences: Preferences): Group {
  if (isWatched(change.path, project, preferences)) return 'watched';
  if (change.status === 'deleted') return 'deleted';
  return matchesAny(preferences.routine, change.path) ? 'routine' : 'other';
}

interface Props {
  project: Project; preferences: Preferences; overview: Overview; selection: Selection | null;
  onSelect: Select; onStar: (path: string) => void;
  /** Missing when a fixed number of days is shown, because ticking off has no effect there. */
  onSeen?: (change: Change) => void;
}

export function ChangesView(props: Props) {
  const { t } = useTranslation();
  const { project, preferences, overview } = props;
  const [filter, setFilter] = useState('');
  const groups: Record<Group, Change[]> = { watched: [], deleted: [], other: [], routine: [] };
  const wanted = filter.trim().toLowerCase();
  for (const change of overview.changes) if (change.path.toLowerCase().includes(wanted)) groups[groupOf(change, project, preferences)].push(change);
  const shown = (Object.keys(groups) as Group[]).filter(group => groups[group].length);

  if (!overview.changes.length) return <Message>{t('nothingNew')}</Message>;
  return <>
    <label className="filter"><Search size={14} aria-hidden="true" /><span className="sr-only">{t('filter')}</span>
      <input type="search" value={filter} placeholder={t('filter')} onChange={event => setFilter(event.target.value)} /></label>
    {!shown.length && <Message>{t('noMatch')}</Message>}
    {shown.map(group => <ChangeGroup key={group} group={group} changes={groups[group]} startOpen={group !== 'routine'} {...props} />)}
  </>;
}

function ChangeGroup({ group, changes, startOpen, ...props }: Props & { group: Group; changes: Change[]; startOpen: boolean }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(startOpen);
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  const sorted = changes.toSorted((a, b) => b.commits - a.commits || a.path.localeCompare(b.path));
  return <section className={`group is-${group}`}>
    <button type="button" className="group-head" aria-expanded={open} onClick={() => setOpen(!open)}>
      <ChevronRight size={14} aria-hidden="true" />{t(`group.${group}`)}<span className="count">{changes.length}</span>
    </button>
    {open && <ul>{sorted.slice(0, limit).map(change => <ChangeRow key={change.path} change={change} {...props} />)}</ul>}
    {open && sorted.length > limit && <Button onClick={() => setLimit(limit + ROWS_AT_ONCE)}>{t('showMore', { count: Math.min(ROWS_AT_ONCE, sorted.length - limit) })}</Button>}
  </section>;
}

function ChangeRow({ change, project, preferences, selection, onSelect, onStar, onSeen }: { change: Change } & Props) {
  const { t } = useTranslation();
  const starred = project.starred.includes(change.path);
  const byRule = !starred && isWatched(change.path, project, preferences);
  return <li className="row">
    <IconButton label={t(starred ? 'unwatch' : byRule ? 'watchedByRule' : 'watch')} className={`star ${starred ? 'is-on' : byRule ? 'is-rule' : ''}`} aria-pressed={starred} onClick={() => onStar(change.path)}><Star size={14} /></IconButton>
    <button type="button" className="row-main" aria-current={selection?.path === change.path || undefined}
      onClick={() => onSelect({ path: change.path, oldPath: change.oldPath, origin: { kind: 'start', base: change.base } })}>
      <FileName path={change.path} />
      <StatusTag status={change.status} />
      {change.uncommitted && <span className="tag is-open">{t('uncommitted')}</span>}
      {change.commits > 1 && <span className="times" title={t('timesHint', { count: change.commits })}>{t('times', { count: change.commits })}</span>}
    </button>
    {onSeen && <IconButton label={t('markFile')} className="tick" onClick={() => onSeen(change)}><Check size={15} /></IconButton>}
  </li>;
}
