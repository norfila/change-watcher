import { useState } from 'react';
import type { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { ExternalLink, FileText, FolderOpen } from 'lucide-react';
import { ContextMenu } from '../components/ContextMenu.tsx';
import type { MenuItem } from '../components/ContextMenu.tsx';
import { backend } from '../lib/backend.ts';
import { splitPath } from '../lib/format.ts';
import type { Opening } from '../lib/types.ts';

interface Target { id: string; path: string; x: number; y: number; opening: Opening }

/** The file or folder at this place: `data-path` on it or in its row, `data-project` on something around it. */
function fileAt(target: EventTarget): { id: string; path: string } | null {
  if (!(target instanceof Element)) return null;
  const holder = target.closest<HTMLElement>('[data-path]') ?? target.closest('.row, .heat-name, .compare > header')?.querySelector<HTMLElement>('[data-path]');
  const id = holder?.closest<HTMLElement>('[data-project]')?.dataset.project;
  return id && holder?.dataset.path ? { id, path: holder.dataset.path } : null;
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

  let menu = null;
  if (target) {
    const { id, path, x, y, opening } = target;
    const open = (label: string, icon: MenuItem['icon'], hint?: string): MenuItem => ({ label, icon, hint, onSelect: () => { backend.openFile(id, path).catch(onError); } });
    const items: MenuItem[] = opening === 'gone' ? [] : [
      ...opening === 'document' ? [open(t('fileMenu.open'), <ExternalLink size={15} aria-hidden="true" />)] : [],
      ...opening === 'text' ? [open(t('fileMenu.text'), <FileText size={15} aria-hidden="true" />, t('fileMenu.textHint'))] : [],
      ...opening === 'folder' ? [open(t('fileMenu.folder'), <FolderOpen size={15} aria-hidden="true" />)]
        : [{ label: t('fileMenu.show'), icon: <FolderOpen size={15} aria-hidden="true" />, onSelect: () => { backend.showInFolder(id, path).catch(onError); } }],
    ];
    const note = opening === 'gone' ? t('fileMenu.gone') : opening === 'other' ? t('fileMenu.other') : undefined;
    menu = <ContextMenu key={`${id} ${path} ${x} ${y}`} title={splitPath(path).name} {...{ x, y, items, note }} onClose={() => setTarget(null)} />;
  }
  return { menu, onContextMenu };
}
