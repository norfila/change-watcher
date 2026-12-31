import { useTranslation } from 'react-i18next';
import { ArrowDown, ArrowDownAZ, ArrowUp, CheckCheck, Eye, EyeOff, FolderOpen, Pencil, Pin, Trash2 } from 'lucide-react';
import { ContextMenu } from '../components/ContextMenu.tsx';
import type { MenuItem } from '../components/ContextMenu.tsx';
import { number } from '../lib/format.ts';
import { canMarkAll } from '../lib/seen.ts';
import type { Overview, Project } from '../lib/types.ts';

export interface ProjectActions {
  onFolder: () => void; onSeenAll: (overview: Overview) => void; onPins: () => void; onNews: (hidden: boolean) => void;
  onRename: () => void; onRemove: () => void;
  /** By so many places. */
  onMove: (by: 1 | -1) => void;
  /** Missing while they are sorted by name. */
  onSort?: () => void;
}
interface Props extends ProjectActions { project: Project; overview: Overview | null; first: boolean; last: boolean; x: number; y: number; onClose: () => void }

/** What can be done with a project in the sidebar without opening it. */
export function ProjectMenu({ project, overview, first, last, x, y, onClose, ...actions }: Props) {
  const { t } = useTranslation();
  const canMark = !!overview && canMarkAll(overview), count = overview?.changes.length ?? 0;
  const icon = { size: 15, 'aria-hidden': true } as const;
  const items: MenuItem[] = [
    { label: t('fileMenu.folder'), icon: <FolderOpen {...icon} />, onSelect: actions.onFolder },
    { label: canMark && count ? t('markAllCount', { count, formatted: number(count) }) : overview && !canMark ? t('allSeen') : t('markAll'), icon: <CheckCheck {...icon} />, apart: true, off: !canMark, onSelect: () => { if (overview) actions.onSeenAll(overview); } },
    { label: t('pins.title'), icon: <Pin {...icon} />, onSelect: actions.onPins },
    project.newsHidden
      ? { label: t('projectMenu.show'), icon: <Eye {...icon} />, onSelect: () => actions.onNews(false) }
      : { label: t('projectMenu.hide'), icon: <EyeOff {...icon} />, onSelect: () => actions.onNews(true) },
    { label: t('projectMenu.up'), hint: 'Alt + ↑', icon: <ArrowUp {...icon} />, apart: true, off: first, onSelect: () => actions.onMove(-1) },
    { label: t('projectMenu.down'), hint: 'Alt + ↓', icon: <ArrowDown {...icon} />, off: last, onSelect: () => actions.onMove(1) },
    ...actions.onSort ? [{ label: t('projectMenu.sort'), icon: <ArrowDownAZ {...icon} />, onSelect: actions.onSort }] : [],
    { label: t('rename.title'), icon: <Pencil {...icon} />, apart: true, onSelect: actions.onRename },
    { label: t('remove.action'), icon: <Trash2 {...icon} />, onSelect: actions.onRemove },
  ];
  return <ContextMenu title={project.name} {...{ x, y, items, onClose }} />;
}
