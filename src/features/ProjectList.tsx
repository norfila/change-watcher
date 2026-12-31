import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, MouseEvent, PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { PinOff } from 'lucide-react';
import { Cut } from '../components/Cut.tsx';
import { number } from '../lib/format.ts';
import { staysAt } from '../lib/order.ts';
import type { Loaded } from '../lib/useLoad.ts';
import type { Overview, Project } from '../lib/types.ts';
import { needsLook } from '../lib/usePins.ts';
import type { PinCheck } from '../lib/usePins.ts';

interface Props {
  projects: Project[]; openId: string | null; overviews: Record<string, Loaded<Overview>>; pins: Record<string, PinCheck[]>;
  onOpen: (id: string) => void;
  /** In front of what is at this place now. */
  onMove: (id: string, to: number) => void;
  onMenu: (id: string, x: number, y: number) => void;
}

/** So far the pointer may slip during a click. */
const SLIP = 6;
/** This close to the end of the list it scrolls during a drag, by so many pixels for each picture. */
const EDGE = 28, SCROLL = 8;

/** The projects in the sidebar. They can be dragged to another place; Alt with an arrow key does the same. */
export function ProjectList({ projects, openId, overviews, pins, onOpen, onMove, onMenu }: Props) {
  const { t } = useTranslation();
  const list = useRef<HTMLElement>(null);
  const press = useRef<{ id: string; x: number; y: number; frame: number } | null>(null);
  /** The click at the end of a drag must not open the project. */
  const swallow = useRef(false);
  const [drag, setDrag] = useState<{ id: string; to: number } | null>(null);
  const moved = useRef<string | null>(null);
  const rowOf = (id: string) => list.current?.querySelector<HTMLElement>(`[data-id="${id}"]`);

  // A row that changes its place loses the focus.
  useLayoutEffect(() => {
    if (moved.current) { const row = rowOf(moved.current); row?.focus({ preventScroll: true }); row?.scrollIntoView({ block: 'nearest' }); }
    moved.current = null;
  }, [projects]);
  // A new project can be at the end, out of sight.
  useEffect(() => { list.current?.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' }); }, [projects.length]);

  function move(id: string, to: number) {
    if (staysAt(projects.findIndex(project => project.id === id), to)) return;
    moved.current = id;
    onMove(id, to);
  }
  function stop() {
    if (press.current) cancelAnimationFrame(press.current.frame);
    press.current = null;
    setDrag(null);
  }
  useEffect(() => {
    if (!drag) return;
    const leave = (event: Event) => {
      if (event instanceof window.KeyboardEvent) { if (event.key !== 'Escape') return; event.preventDefault(); event.stopPropagation(); }
      stop();
    };
    window.addEventListener('keydown', leave, true); window.addEventListener('blur', leave);
    return () => { window.removeEventListener('keydown', leave, true); window.removeEventListener('blur', leave); };
  }, [!drag]);
  useEffect(() => stop, []);

  function follow() {
    const box = list.current, now = press.current;
    if (!box || !now) return;
    const { top, bottom } = box.getBoundingClientRect();
    if (now.y < top + EDGE) box.scrollTop -= SCROLL; else if (now.y > bottom - EDGE) box.scrollTop += SCROLL;
    const rows = [...box.querySelectorAll('[data-id]')].map(row => row.getBoundingClientRect());
    const next = rows.findIndex(row => now.y < row.top + row.height / 2), to = next < 0 ? rows.length : next;
    setDrag(old => old?.id === now.id && old.to === to ? old : { id: now.id, to });
    now.frame = requestAnimationFrame(follow);
  }
  function onPointerMove(event: PointerEvent<HTMLElement>) {
    const now = press.current;
    if (!now) return;
    // Let go beside the list, before it became a drag.
    if (!(event.buttons & 1)) { stop(); return; }
    if (!drag && !swallow.current) {
      if (Math.hypot(event.clientX - now.x, event.clientY - now.y) < SLIP) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      swallow.current = true;
      now.y = event.clientY;
      follow();
    }
    now.y = event.clientY;
  }
  function onKeyDown(event: KeyboardEvent, id: string, at: number) {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return;
    event.preventDefault();
    if (event.key === 'ArrowUp' ? at > 0 : at < projects.length - 1) move(id, event.key === 'ArrowUp' ? at - 1 : at + 2);
  }
  function openMenu(event: MouseEvent, id: string) {
    event.preventDefault();
    stop();
    onMenu(id, event.clientX, event.clientY);
  }

  const from = drag ? projects.findIndex(project => project.id === drag.id) : -1;
  const line = drag && !staysAt(from, drag.to) ? drag.to : null;
  return <nav ref={list} aria-label={t('projects')} className={drag ? 'is-dragging' : undefined}>
    <h2>{t('projects')}</h2>
    {projects.map(({ id, name, path, newsHidden }, at) => {
      const overview = overviews[id];
      const place = line === at ? 'is-before' : line === projects.length && at === line - 1 ? 'is-after' : '';
      // The `tabIndex` gives it the focus after a click on a Mac too.
      return <button key={id} type="button" tabIndex={0} data-id={id} className={`nav ${place} ${id === drag?.id ? 'is-moving' : ''}`} title={newsHidden ? `${path}\n${t('newsChoice.hidden')}` : path} aria-current={id === openId || undefined} aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
        onClick={event => { if (swallow.current && event.detail) return; onOpen(id); }}
        onContextMenu={event => openMenu(event, id)} onKeyDown={event => onKeyDown(event, id, at)}
        onPointerDown={event => { swallow.current = false; if (event.button === 0 && event.pointerType !== 'touch') press.current = { id, x: event.clientX, y: event.clientY, frame: 0 }; }}
        onPointerMove={onPointerMove} onPointerUp={() => { if (drag) move(drag.id, drag.to); stop(); }} onPointerCancel={stop}>
        <span><Cut text={name} end={10} /></span>{pins[id]?.some(needsLook) && <PinOff size={14} className="nav-alert" aria-label={t('pins.titleGone')} />}{overview?.error ? <span className="badge is-error">!</span> : !!overview?.data?.changes.length && <span className="badge">{number(overview.data.changes.length)}</span>}
      </button>;
    })}
  </nav>;
}
