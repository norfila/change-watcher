import { useState } from 'react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, FileText, FolderOpen } from 'lucide-react';
import { ContextMenu } from '../components/ContextMenu.tsx';
import type { MenuItem } from '../components/ContextMenu.tsx';
import { backend } from '../lib/backend.ts';
import { splitPath } from '../lib/format.ts';
import { isMac, useShortcuts } from '../lib/shortcuts.ts';
import type { Opening } from '../lib/types.ts';

interface Target { id: string; path: string; x: number; y: number; opening: Opening; branch: boolean }

/** The file or folder at this place: `data-path` on it or in its row, `data-project` on something around it. */
function fileAt(target: EventTarget): { id: string; path: string; branch: boolean } | null {
  if (!(target instanceof Element)) return null;
  const holder = target.closest<HTMLElement>('[data-path]') ?? target.closest('.row, .compare > header')?.querySelector<HTMLElement>('[data-path]');
  const { project: id, branch } = holder?.closest<HTMLElement>('[data-project]')?.dataset ?? {};
  return id && holder?.dataset.path ? { id, path: holder.dataset.path, branch: branch !== undefined } : null;
}

/** One menu for every place that names a file. The Rust side decides what may be opened. */
export function useFileMenu(onError: (error: unknown) => void) {
  const { t } = useTranslation();
  const [target, setTarget] = useState<Target | null>(null);

  function onContextMenu(event: MouseEvent) {
    const file = fileAt(event.target);
    if (!file) return;
    event.preventDefault();
    const { clientX: x, clientY: y } = event;
    backend.opening(file.id, file.path).then(opening => setTarget({ ...file, x, y, opening }), onError);
  }

  // Windows and Linux open the menu of the focused row with this key by themselves.
  useShortcuts((event, target) => {
    if (!isMac || event.key !== 'F10' || !event.shiftKey) return;
    event.preventDefault();
    const { left, bottom } = target.getBoundingClientRect();
    target.dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: left, clientY: bottom }));
  });

  let menu = null;
  if (target) {
    const { id, path, x, y, opening, branch } = target;
    const open = (label: string, icon: MenuItem['icon'], hint?: string): MenuItem => ({ label, icon, hint, onSelect: () => { backend.openFile(id, path).catch(onError); } });
    const items: MenuItem[] = opening === 'gone' ? [] : [
      ...opening === 'document' ? [open(t('fileMenu.open'), <ExternalLink size={15} aria-hidden="true" />)] : [],
      ...opening === 'text' ? [open(t('fileMenu.text'), <FileText size={15} aria-hidden="true" />, t('fileMenu.textHint'))] : [],
      ...opening === 'folder' ? [open(t('fileMenu.folder'), <FolderOpen size={15} aria-hidden="true" />)]
        : [{ label: t('fileMenu.show'), icon: <FolderOpen size={15} aria-hidden="true" />, onSelect: () => { backend.showInFolder(id, path).catch(onError); } }],
    ];
    const note = opening === 'gone' ? t(branch ? 'fileMenu.notHere' : 'fileMenu.gone') : opening === 'other' ? t('fileMenu.other') : branch ? t('fileMenu.branch') : undefined;
    menu = <ContextMenu key={`${id} ${path} ${x} ${y}`} title={splitPath(path).name} {...{ x, y, items, note }} onClose={() => setTarget(null)} />;
  }
  return { menu, onContextMenu };
}
