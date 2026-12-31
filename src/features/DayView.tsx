import { Fragment, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { IconButton } from '../components/Controls.tsx';
import { Cut } from '../components/Cut.tsx';
import { hourOf, perDay, stretchesOf, workDays } from '../lib/day.ts';
import type { Stretch } from '../lib/day.ts';
import { dayTitle, shortDay, time } from '../lib/format.ts';
import { useKept } from '../lib/kept.ts';
import { shortSubject } from '../lib/news.ts';
import type { Moment } from '../lib/types.ts';
import { CommitDialog } from './CommitDialog.tsx';
import './day.css';

const COMMITS_SHOWN = 8;
/** A window lower than this has no room for the lanes above the stories. */
const LOW = 700;
/** Always the whole day, so that nothing moves when another day is chosen. */
const HOURS = 24, STEP = 4;

/** One project. Merges don't belong here; what they join has its own commits. */
export interface Lane { projectId: string; name: string; commits: Moment[] }

const span = ({ from, to }: Stretch) => time(from) === time(to) ? time(to) : `${time(from)} – ${time(to)}`;

/** When work was done on one day. The small bars are for `trend` days; `note` says what is counted. */
export function DayView({ lanes: all, trend, note, onOpen }: { lanes: Lane[]; trend: number; note: string; onOpen: (projectId: string) => void }) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useKept<number | null>('day chosen', null);
  const [picked, setPicked] = useState<{ lane: string; from: number } | null>(null);
  const [more, setMore] = useKept('day more', false);
  // In a low window the stories come first.
  const [unfolded, setUnfolded] = useKept('day unfolded', () => window.innerHeight >= LOW);
  const [moreCommits, setMoreCommits] = useState(false);
  const [commit, setCommit] = useState<{ projectId: string; id: string; subject: string } | null>(null);

  const track = useRef<HTMLDivElement>(null);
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
  const working = rows.filter(row => row.count);
  const shown = more ? rows : working;
  const lane = rows.find(row => row.projectId === picked?.lane);
  const open = lane?.stretches.find(stretch => stretch.from === picked?.from);
  const close = () => { track.current?.querySelector<HTMLElement>('.stretch[aria-expanded=true]')?.focus(); setPicked(null); };
  const go = (by: number) => {
    if (!days[at + by]) return;
    setChosen(at + by === days.length - 1 ? null : days[at + by]); setPicked(null);
  };
  const most = Math.max(...lanes.flatMap(lane => perDay(lane.commits, trend)));

  // Right below its own project; at the end of a long list it would open out of sight.
  const commitList = lane && open && <div className="stretch-commits">
      <header><h3>{lane.name}</h3><p>{span(open)}</p><IconButton label={t('close')} onClick={close}><X size={14} /></IconButton></header>
      <ul>{(moreCommits ? open.commits : open.commits.slice(0, COMMITS_SHOWN)).map(({ id, time: at, subject }) => <li key={id}><button type="button" title={subject} onClick={() => setCommit({ projectId: lane.projectId, id, subject })}><time>{time(at)}</time><span>{shortSubject(subject, lane.name)}</span></button></li>)}</ul>
      {!moreCommits && open.commits.length > COMMITS_SHOWN && <button type="button" className="link" onClick={() => setMoreCommits(true)}>{t('showMore', { count: open.commits.length - COMMITS_SHOWN })}</button>}
    </div>;

  return <section className="day-view" style={{ '--steps': HOURS / STEP } as CSSProperties}>
    <header>
      <h2><button type="button" className="day-fold" aria-expanded={unfolded} onClick={() => setUnfolded(!unfolded)}><ChevronRight size={14} aria-hidden="true" />{dayTitle(rows.flatMap(row => row.stretches)[0].from)}</button></h2><p>{unfolded ? note : t('day.total', { count: rows.reduce((sum, row) => sum + row.count, 0), projects: t('news.projects', { count: working.length }) })}</p>
      <IconButton label={t('day.before')} aria-disabled={at === 0} onClick={() => go(-1)}><ChevronLeft size={16} /></IconButton>
      <IconButton label={t('day.after')} aria-disabled={at === days.length - 1} onClick={() => go(1)}><ChevronRight size={16} /></IconButton>
    </header>
    {unfolded && <><div className="lanes" ref={track}>
      {shown.map(row => <Fragment key={row.projectId}><div className="lane">
        <button type="button" className="lane-name" title={row.name} onClick={() => onOpen(row.projectId)}><Cut text={row.name} end={10} /></button>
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
      </div>{row === lane && commitList}</Fragment>)}
      <div className="lane is-hours" aria-hidden="true"><div className="hours">{Array.from({ length: HOURS / STEP + 1 }, (_, n) => <span key={n} style={{ left: `${100 * n * STEP / HOURS}%` }}>{time(new Date(2000, 0, 1, n * STEP).getTime() / 1000)}</span>)}</div></div>
    </div>
    {rows.length > working.length && <button type="button" className="link" onClick={() => setMore(!more)}>{more ? t('day.onlyWorking') : t('day.idle', { count: rows.length - working.length })}</button>}</>}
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
