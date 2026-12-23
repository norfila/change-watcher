import { useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Panes } from '../lib/types.ts';
import './splitter.css';

export type Pane = keyof Panes;
export type Resize = (pane: Pane, width: number | null) => void;

/** The limits also hold when the window gets smaller than it was when the width was chosen. */
const LIMITS: Record<Pane, { name: string; min: number; max: string }> = {
  sidebar: { name: '--sidebar', min: 160, max: 'min(420px, calc(100% - 580px))' },
  list: { name: '--list', min: 220, max: 'calc(100% - 320px)' },
  // The list next to a side-by-side comparison starts narrower, so it has a width of its own.
  split: { name: '--list', min: 220, max: 'calc(100% - 320px)' },
  watched: { name: '--watched', min: 180, max: 'calc(100% - 320px)' },
};
const STEP = 16;

const column = (pane: Pane, width: number) => `clamp(${LIMITS[pane].min}px, ${width}px, ${LIMITS[pane].max})`;
/** For the grid that holds the pane; without a chosen width the style sheet decides. */
export const paneStyle = (panes: Panes, pane: Pane): CSSProperties => {
  const width = panes[pane];
  return width === undefined ? {} : { [LIMITS[pane].name]: column(pane, width) } as CSSProperties;
};

/** The border between two panes. `after`: the pane it resizes comes after it. */
export function Splitter({ pane, after = false, onResize }: { pane: Pane; after?: boolean; onResize: Resize }) {
  const { t } = useTranslation();
  const drag = useRef<{ x: number; width: number } | null>(null);
  const [now, setNow] = useState(0);
  const paneOf = (line: Element) => (after ? line.nextElementSibling : line.previousElementSibling)!;
  const widthOf = (line: Element) => Math.round(paneOf(line).getBoundingClientRect().width);
  // While it moves only the style changes; drawing long lists again for every pixel would be slow.
  const show = (line: HTMLElement, width: number) => line.parentElement!.style.setProperty(LIMITS[pane].name, column(pane, width));
  /** What the limits made of it is what is saved. */
  const keep = (line: HTMLElement) => { const width = widthOf(line); setNow(width); onResize(pane, width); };
  const reset = (line: HTMLElement) => { line.parentElement!.style.removeProperty(LIMITS[pane].name); onResize(pane, null); };
  const move = (line: HTMLElement, by: number, from: number) => show(line, from + (after ? -by : by));

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const line = event.currentTarget;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { move(line, event.key === 'ArrowRight' ? STEP : -STEP, widthOf(line)); keep(line); }
    else if (event.key === 'Enter') reset(line);
    else if (event.key !== ' ') return;
    event.preventDefault();
  }
  function onPointerUp(event: PointerEvent<HTMLElement>) {
    const moved = drag.current && drag.current.x !== event.clientX;
    drag.current = null;
    if (moved) keep(event.currentTarget);
  }
  return <div role="separator" aria-orientation="vertical" aria-label={t(`resize.${pane}`)} aria-valuenow={now} title={t('resize.hint')} tabIndex={0} className="splitter"
    onFocus={event => setNow(widthOf(event.currentTarget))} onKeyDown={onKeyDown} onDoubleClick={event => reset(event.currentTarget)}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { x: event.clientX, width: widthOf(event.currentTarget) };
    }}
    onPointerMove={event => { if (drag.current) move(event.currentTarget, event.clientX - drag.current.x, drag.current.width); }}
    onPointerUp={onPointerUp} onPointerCancel={onPointerUp} />;
}
