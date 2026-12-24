import { useRef, useState } from 'react';
import type { CSSProperties, KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { LineCounts } from '../components/LineCounts.tsx';
import { dateTime, fullDate, number } from '../lib/format.ts';
import { drawLife } from '../lib/life.ts';
import type { Bar, Moment } from '../lib/life.ts';
import './life.css';

/** Not committed yet; a commit has its id. */
export const OPEN = '';
const idOf = ({ commit }: Moment) => commit ?? OPEN;

interface Props {
  moments: Moment[];
  /** The first bar made the file; otherwise there were more before it than are shown. */
  whole: boolean;
  /** The bar whose change is on the screen. */
  shown: string | null;
  onPick: (id: string) => void;
}

/** What was added to one file and removed from it over time, a bar for each commit. */
export function LifeStrip({ moments, whole, shown, onPick }: Props) {
  const { t } = useTranslation();
  const [pointed, setPointed] = useState<string | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const { bars, top } = drawLife(moments, whole);
  const named = bars.find(bar => idOf(bar) === pointed) ?? bars.find(bar => idOf(bar) === shown);
  const commits = moments.filter(({ commit }) => commit !== null);
  const [from, to] = [commits[0], commits.at(-1)!].map(({ time }) => fullDate(time));
  // One stop for Tab; the arrow keys go from bar to bar.
  const stop = bars.some(bar => idOf(bar) === shown) ? shown : idOf(bars.at(-1)!);
  function onKeyDown(event: KeyboardEvent) {
    const by = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!by || event.ctrlKey || event.altKey || event.metaKey) return;
    event.preventDefault();
    const buttons = [...strip.current?.querySelectorAll('button') ?? []];
    buttons[buttons.indexOf(document.activeElement as HTMLButtonElement) + by]?.focus();
  }
  const title = (bar: Bar) => bar.commit === null ? t('origin.open') : `${dateTime(bar.time)} · ${bar.subject}`;
  const label = (bar: Bar) => `${title(bar)}, ${bar.counts ? t('lines', { added: number(bar.counts.added), removed: number(bar.counts.removed) }) : t('life.noText')}`;
  return <section className="life" aria-label={t('life.title')}>
    <div className="life-bars" role="group" aria-label={t('life.title')} ref={strip} style={{ '--top': `${top * 100}%` } as CSSProperties} onKeyDown={onKeyDown} onPointerLeave={() => setPointed(null)}>
      {bars.map(bar => {
        const id = idOf(bar);
        return <button key={id} type="button" aria-label={label(bar)} aria-pressed={id === shown} tabIndex={id === stop ? 0 : -1} className={bar.commit === null ? 'is-open' : ''}
          onClick={() => onPick(id)} onPointerEnter={() => setPointed(id)} onFocus={() => setPointed(id)} onBlur={() => setPointed(null)}>
          <span className="life-up">{bar.counts ? bar.counts.added > 0 && <i className={bar.cut ? 'is-cut' : ''} style={{ height: `${bar.up * 100}%` }} /> : <i className="is-unknown" />}</span>
          <span className="life-down">{!!bar.counts?.removed && <i style={{ height: `${bar.down * 100}%` }} />}</span>
        </button>;
      })}
    </div>
    <p className="life-text">{named
      ? <><span>{title(named)}</span>{named.counts ? <LineCounts {...named.counts} /> : <span>{t('life.noText')}</span>}</>
      : <span>{t(from === to ? (whole ? 'life.day' : 'life.newestDay') : whole ? 'life.all' : 'life.newest', { count: commits.length, from, to })}</span>}</p>
  </section>;
}
