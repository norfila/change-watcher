import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';

/** Cmd takes the place of Ctrl there. */
export const isMac = navigator.userAgent.includes('Macintosh');

/** Listens for keys in the whole window. Dialogs and controls that use a key themselves come first. */
export function useShortcuts(handle: (event: KeyboardEvent, target: HTMLElement) => void) {
  const latest = useRef(handle);
  latest.current = handle;
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('[role=dialog], [role=menu]')) return;
      latest.current(event, event.target instanceof HTMLElement ? event.target : document.body);
    };
    window.addEventListener('keydown', listen);
    return () => window.removeEventListener('keydown', listen);
  }, []);
}

export const isTyping = (target: HTMLElement) => !!target.closest('input:not([type=checkbox]), textarea, .app-select');
const isControl = (target: HTMLElement) => !!target.closest('button, a, input, textarea');

interface ListKeys {
  /** The column with the files; its rows are `button.row-main`. They need a `tabIndex`, or a click on a Mac does not give them the focus. */
  list: () => HTMLElement | null;
  selected: boolean;
  onClose: () => void;
}

const isFolder = (row: HTMLElement) => row.matches('.folder-row');
/** Files, and in the folder view the folders between them. */
const rowsIn = (list: HTMLElement | null) => [...(list?.querySelectorAll<HTMLElement>('button.row-main, button.folder-row') ?? [])];
const currentRow = (rows: HTMLElement[]) => {
  const focused = rows.indexOf(document.activeElement as HTMLElement);
  return focused >= 0 ? focused : rows.findIndex(row => row.hasAttribute('aria-current'));
};
/** A folder only gets the focus; opening it is a step of its own. */
function openRow(row: HTMLElement) {
  row.focus();
  if (!isFolder(row)) row.click();
}

/** Opens the file after the current one, or before it at the end of the list. Says whether there was one. */
export function openNeighbour(list: HTMLElement | null): boolean {
  const rows = rowsIn(list).filter(row => !isFolder(row));
  const now = rows.findIndex(row => row.hasAttribute('aria-current'));
  const next = rows[now + 1] ?? rows[now - 1];
  if (next) openRow(next);
  return !!next;
}

/** Moving through the files, in every view that lists some. */
export function useListKeys({ list, selected, onClose }: ListKeys) {
  useShortcuts((event, target) => {
    const { key } = event;
    const column = list();
    const filter = column?.querySelector<HTMLInputElement>('input[type=search]');
    if ((event.ctrlKey || event.metaKey) && !event.altKey && key.toLowerCase() === 'f') {
      if (!filter) return;
      event.preventDefault();
      filter.focus();
      filter.select();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const rows = rowsIn(column);
    const inFilter = target === filter;
    if (isTyping(target) && !(inFilter && (key === 'ArrowDown' || key === 'Escape'))) return;

    const now = currentRow(rows);
    const row = rows[now];
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      if (!rows.length) return;
      event.preventDefault();
      const next = now < 0 ? (key === 'ArrowDown' ? 0 : rows.length - 1) : now + (key === 'ArrowDown' ? 1 : -1);
      if (rows[next]) openRow(rows[next]);
      return;
    }
    if (key === 'Escape') {
      if (inFilter && filter?.value) return;
      if (inFilter) (row ?? rows[0])?.focus();
      else if (selected) { event.preventDefault(); onClose(); row?.focus(); }
      return;
    }
    if ((key === 'ArrowLeft' || key === 'ArrowRight') && row && target === row && rows.some(isFolder)) {
      event.preventDefault();
      const open = row.getAttribute('aria-expanded') === 'true';
      if (isFolder(row) && open === (key === 'ArrowLeft')) row.click();
      else if (key === 'ArrowRight') { if (isFolder(row) && rows[now + 1]) openRow(rows[now + 1]); }
      else rows.slice(0, now).findLast(other => isFolder(other) && Number(other.dataset.depth) < Number(row.dataset.depth))?.focus();
      return;
    }
    // The rest belongs to the open file, unless another control has the focus.
    const onRow = target === row;
    if (!row?.hasAttribute('aria-current') || !(onRow || !isControl(target))) return;
    const button = (name: string) => row.closest('.row')?.querySelector<HTMLElement>(name);
    if (key === 'Enter') {
      const tick = button('.tick');
      if (!tick) return;
      event.preventDefault();
      // A key that is held down must not wave a whole list through.
      if (!event.repeat) tick.click();
    } else if (key === ' ') {
      const body = document.querySelector('.compare-body');
      event.preventDefault();
      body?.scrollBy({ top: (event.shiftKey ? -0.85 : 0.85) * body.clientHeight });
    } else if (key.toLowerCase() === 's' && !event.repeat) button('.star')?.click();
  });
}

/** For lists that only open something with Enter: the arrow keys just move between the `data-stop` buttons. Those that stay on the screen after a click need a `tabIndex`, see `ListKeys`. */
export function useStops(container: RefObject<HTMLElement | null>) {
  useShortcuts((event, target) => {
    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.ctrlKey || event.altKey || event.metaKey || isTyping(target)) return;
    const stops = [...container.current?.querySelectorAll<HTMLElement>('[data-stop]') ?? []];
    const now = stops.indexOf(document.activeElement as HTMLElement);
    const next = stops[now < 0 ? 0 : now + (event.key === 'ArrowDown' ? 1 : -1)];
    event.preventDefault();
    next?.focus();
    next?.scrollIntoView({ block: 'nearest' });
  });
}

/** When what had the focus is gone, the open file gets it, or the page itself, so that the keyboard goes on from there. */
export function refocus() {
  if (document.activeElement && document.activeElement !== document.body) return;
  const page = document.querySelector<HTMLElement>('main');
  (page?.querySelector<HTMLElement>('.row-main[aria-current]') ?? page)?.focus({ preventScroll: true });
}
