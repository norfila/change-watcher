import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, Checkbox, Message, Segmented } from '../components/Controls.tsx';
import { FileName } from '../components/FileName.tsx';
import { shortDay } from '../lib/format.ts';
import { heatMap } from '../lib/history.ts';
import { matchesAny } from '../lib/patterns.ts';
import type { Preferences, Recent } from '../lib/types.ts';
import type { Select, Selection } from './selection.ts';
import './heat.css';

const ROWS_AT_ONCE = 40;

export function HeatView({ recent, days, preferences, selection, onSelect }: { recent: Recent; days: number; preferences: Preferences; selection: Selection | null; onSelect: Select }) {
  const { t } = useTranslation();
  const [by, setBy] = useState<'files' | 'folders'>('files');
  const [hide, setHide] = useState(true);
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  const rows = useMemo(() => heatMap(recent.commits, days, by, path => hide && matchesAny(preferences.routine, path)), [recent, days, by, hide, preferences.routine]);
  const most = rows.reduce((max, row) => Math.max(max, ...row.days), 1);
  const today = new Date();
  const dates = Array.from({ length: days }, (_, n) => shortDay(new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1 - n))));
  const every = days > 14 ? 5 : days > 7 ? 2 : 1;
  const style = { '--days': days } as CSSProperties;

  return <>
    <div className="heat-bar">
      <Segmented label={t('heat.show')} value={by} onChange={setBy} options={[{ value: 'files', label: t('heat.files') }, { value: 'folders', label: t('heat.folders') }]} />
      <Checkbox checked={hide} onChange={setHide}>{t('heat.hideRoutine')}</Checkbox>
    </div>
    {recent.cut && <Message tone="note">{t('recent.cut', { count: recent.commits.length })}</Message>}
    {!rows.length ? <Message>{t('heat.empty')}</Message> : <div className="heat" role="table" style={style}>
      <div className="heat-row is-head" role="row">
        <span role="columnheader">{t('heat.name')}</span>
        {dates.map((date, n) => <span key={n} role="columnheader" aria-label={date}>{(days - 1 - n) % every === 0 ? date : ''}</span>)}
        <span role="columnheader">{t('heat.total')}</span>
      </div>
      {rows.slice(0, limit).map(row => <div key={row.path} className="heat-row" role="row">
        <span role="rowheader" className="heat-name">{by === 'files'
          ? <button type="button" className="row-main" aria-current={selection?.path === row.path || undefined} onClick={() => onSelect({ path: row.path, oldPath: null, origin: { kind: 'previous' } })}><FileName path={row.path} /></button>
          : <span className="row-main">{row.path || t('recent.topFolder')}</span>}</span>
        {row.days.map((count, n) => <span key={n} role="cell" className={`cell ${count ? 'is-hot' : ''}`} style={count ? { '--heat': `${Math.round(18 + 82 * count / most)}%` } as CSSProperties : undefined}
          title={t('heat.cell', { path: row.path || t('recent.topFolder'), day: dates[n], count })} data-strong={count / most > 0.5 || undefined}>{count || ''}</span>)}
        <span role="cell" className="heat-total">{row.total}</span>
      </div>)}
    </div>}
    {rows.length > limit && <Button onClick={() => setLimit(limit + ROWS_AT_ONCE)}>{t('showMore', { count: Math.min(ROWS_AT_ONCE, rows.length - limit) })}</Button>}
  </>;
}
