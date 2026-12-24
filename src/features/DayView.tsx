import { useMemo, useState } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { IconButton } from '../components/Controls.tsx';
import { hourOf, perDay, stretchesOf, workDays } from '../lib/day.ts';
import type { Stretch } from '../lib/day.ts';
import { dayTitle, shortDay, time } from '../lib/format.ts';
import { shortSubject } from '../lib/news.ts';
import type { Moment } from '../lib/types.ts';
import { CommitDialog } from './CommitDialog.tsx';
import './day.css';

const LANES_SHOWN = 8;
const COMMITS_SHOWN = 8;
/** Always the whole day, so that nothing moves when another day is chosen. */
const HOURS = 24, STEP = 4;

/** One project. Merges don't belong here; what they join has its own commits. */
export interface Lane { projectId: string; name: string; commits: Moment[] }

const span = ({ from, to }: Stretch) => time(from) === time(to) ? time(to) : `${time(from)} – ${time(to)}`;

/** When work was done on one day. The small bars are for `trend` days; `note` says what is counted. */
export function DayView({ lanes: all, trend, note, onOpen }: { lanes: Lane[]; trend: number; note: string; onOpen: (projectId: string) => void }) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<number | null>(null);
  const [picked, setPicked] = useState<{ lane: string; from: number } | null>(null);
  const [more, setMore] = useState(false);
  const [moreCommits, setMoreCommits] = useState(false);
  const [commit, setCommit] = useState<{ projectId: string; id: string; subject: string } | null>(null);

  const lanes = useMemo(() => all.filter(lane => lane.commits.length), [all]);
  const days = useMemo(() => workDays(lanes.flatMap(lane => lane.commits)), [lanes]);
  // Without a choice, or if that day is gone, the newest one.
  const at = chosen !== null && days.includes(chosen) ? days.indexOf(chosen) : days.length - 1;
  const rows = useMemo(() => lanes.map(lane => {
    const stretches = stretchesOf(lane.commits, days[at]);
    return { ...lane, stretches, count: stretches.reduce((sum, { commits }) => sum + commits.length, 0) };
  }), [lanes, days, at]);
  if (!days.length) return null;

  const place = (seconds: number) => 100 * hourOf(seconds) / HOURS;
  const shown = more || rows.length <= LANES_SHOWN + 1 ? rows : rows.slice(0, LANES_SHOWN);
  const lane = rows.find(row => row.projectId === picked?.lane);
  const open = lane?.stretches.find(stretch => stretch.from === picked?.from);
  const go = (by: number) => { setChosen(at + by === days.length - 1 ? null : days[at + by]); setPicked(null); };
  const most = Math.max(...lanes.flatMap(lane => perDay(lane.commits, trend)));

  return <section className="day-view" style={{ '--steps': HOURS / STEP } as CSSProperties}>
    <header>
      <h2>{dayTitle(rows.flatMap(row => row.stretches)[0].from)}</h2><p>{note}</p>
      <IconButton label={t('day.before')} disabled={at === 0} onClick={() => go(-1)}><ChevronLeft size={16} /></IconButton>
      <IconButton label={t('day.after')} disabled={at === days.length - 1} onClick={() => go(1)}><ChevronRight size={16} /></IconButton>
    </header>
    <div className="lanes">
      {shown.map(row => <div key={row.projectId} className="lane">
        <button type="button" className="lane-name" title={row.name} onClick={() => onOpen(row.projectId)}>{row.name}</button>
        <Trend counts={perDay(row.commits, trend)} most={most} name={row.name} />
        <div className="track">{row.stretches.map(stretch => {
          const left = place(stretch.from), width = place(stretch.to) - left;
          const label = t('day.stretch', { name: row.name, time: span(stretch), count: stretch.commits.length });
          const isOpen = open === stretch;
          return <button key={stretch.from} type="button" className="stretch" aria-expanded={isOpen} aria-label={label} title={label} style={{ '--left': `${left}%`, '--width': `${width}%` } as CSSProperties}
            onClick={() => { setPicked(isOpen ? null : { lane: row.projectId, from: stretch.from }); setMoreCommits(false); }}>
            <span className="ticks">{[...new Set(stretch.commits.map(({ time }) => width ? Math.round(1000 * (place(time) - left) / width) / 10 : 50))].map(x => <i key={x} style={{ left: `${x}%` }} />)}</span>
          </button>;
        })}</div>
        <span className="lane-count" title={t('summary.commits', { count: row.count })}>{row.count || ''}</span>
      </div>)}
      <div className="lane is-hours" aria-hidden="true"><div className="hours">{Array.from({ length: HOURS / STEP + 1 }, (_, n) => <span key={n} style={{ left: `${100 * n * STEP / HOURS}%` }}>{time(new Date(2000, 0, 1, n * STEP).getTime() / 1000)}</span>)}</div></div>
    </div>
    {rows.length > shown.length && <button type="button" className="link" onClick={() => setMore(true)}>{t('showMore', { count: rows.length - shown.length })}</button>}
    {lane && open && <div className="stretch-commits">
      <header><h3>{lane.name}</h3><p>{span(open)}</p><IconButton label={t('close')} onClick={() => setPicked(null)}><X size={14} /></IconButton></header>
      <ul>{(moreCommits ? open.commits : open.commits.slice(0, COMMITS_SHOWN)).map(({ id, time: at, subject }) => <li key={id}><button type="button" title={subject} onClick={() => setCommit({ projectId: lane.projectId, id, subject })}><time>{time(at)}</time><span>{shortSubject(subject, lane.name)}</span></button></li>)}</ul>
      {!moreCommits && open.commits.length > COMMITS_SHOWN && <button type="button" className="link" onClick={() => setMoreCommits(true)}>{t('showMore', { count: open.commits.length - COMMITS_SHOWN })}</button>}
    </div>}
    {commit && <CommitDialog projectId={commit.projectId} commit={commit.id} subject={commit.subject} onClose={() => setCommit(null)} />}
  </section>;
}

/** Commits per day. All projects share one scale; its root keeps a day with 5 commits visible next to one with 150. */
function Trend({ counts, most, name }: { counts: number[]; most: number; name: string }) {
  const { t } = useTranslation();
  const now = new Date();
  const date = (n: number) => shortDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (counts.length - 1 - n)));
  const top = counts.indexOf(Math.max(...counts));
  return <span className="trend" role="img" aria-label={t('day.trend', { name, days: counts.length, day: date(top), count: counts[top] })}>
    {counts.map((count, n) => <span key={n} title={`${date(n)}: ${t('summary.commits', { count })}`}><i className={count ? '' : 'is-none'} style={{ height: `${100 * Math.sqrt(count / most)}%` }} /></span>)}
  </span>;
}
