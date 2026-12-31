import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import './context-menu.css';

/** `apart`: a line above it. `off`: it can't be chosen now, but keeps its place. */
export interface MenuItem { label: string; hint?: string; icon: ReactNode; apart?: boolean; off?: boolean; onSelect: () => void }

const MARGIN = 8;

/** A menu at a point of the window. With no items it only shows its note. */
export function ContextMenu({ title, x, y, items, note, onClose }: { title: string; x: number; y: number; items: MenuItem[]; note?: string; onClose: () => void }) {
  const menu = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const [position, setPosition] = useState({ left: x, top: y });

  useLayoutEffect(() => {
    const { width, height } = menu.current!.getBoundingClientRect();
    setPosition({ left: Math.max(MARGIN, Math.min(x, window.innerWidth - width - MARGIN)), top: Math.max(MARGIN, y + height + MARGIN > window.innerHeight ? y - height : y) });
  }, [x, y]);

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    (menu.current?.querySelector<HTMLElement>('button') ?? menu.current)?.focus({ preventScroll: true });
    const leave = (event: Event) => { if (!(event.target instanceof Node && menu.current?.contains(event.target))) close.current(); };
    const names = ['pointerdown', 'wheel', 'resize', 'blur'] as const;
    for (const name of names) window.addEventListener(name, leave, true);
    return () => {
      for (const name of names) window.removeEventListener(name, leave, true);
      // Back to the row, unless something else was clicked in the meantime.
      if (before?.isConnected && (document.activeElement === document.body || document.activeElement === null)) before.focus({ preventScroll: true });
    };
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    // While the menu is open, no key may reach the list behind it.
    event.stopPropagation();
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); onClose(); return; }
    const buttons = [...menu.current!.querySelectorAll<HTMLElement>('button')];
    const now = buttons.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: now + 1, ArrowUp: now - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    buttons.at(next % buttons.length)?.focus();
  }

  return createPortal(<div ref={menu} className="context-menu" role="menu" aria-label={title} tabIndex={-1} style={position} onKeyDown={onKeyDown} onContextMenu={event => event.preventDefault()}>
    <p className="context-menu-title" title={title}>{title}</p>
    {items.map(({ label, hint, icon, apart, off, onSelect }) => <button key={label} type="button" role="menuitem" tabIndex={-1} className={apart ? 'is-apart' : undefined} aria-disabled={off || undefined} title={hint} onPointerMove={event => event.currentTarget.focus({ preventScroll: true })}
      onClick={() => { if (off) return; onClose(); onSelect(); }}>{icon}{label}</button>)}
    {note && <p className="context-menu-note">{note}</p>}
  </div>, document.body);
}
