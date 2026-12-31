import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox, Message } from '../components/Controls.tsx';
import { FileName } from '../components/FileName.tsx';
import { number, splitPath } from '../lib/format.ts';
import { useKept } from '../lib/kept.ts';
import { backAndForth, isIn, joinSmall, placeTiles, tilesOf } from '../lib/map.ts';
import type { Tile } from '../lib/map.ts';
import { matchesAny } from '../lib/patterns.ts';
import type { Churn, FileChurn, Preferences } from '../lib/types.ts';
import type { Select, Selection } from './selection.ts';
import './map.css';

const HEIGHT = 440;
const FILES_SHOWN = 8;

/** Compared with the time before the first change that is counted, so that the comparison fits the number. */
const select = ({ path, oldPath, base }: FileChurn): Selection => ({ path, oldPath, origin: { kind: 'start', base, undone: false, unreadSince: null } });

interface Props { keep: string; churn: Churn; unseen: Set<string>; preferences: Preferences; selection: Selection | null; onSelect: Select }

/** Where a lot changed: the area is the number of changed lines. */
export function MapView({ keep, churn, unseen, preferences, selection, onSelect }: Props) {
  const { t } = useTranslation();
  const [folder, setFolder] = useKept(`${keep} map folder`, '');
  const [hide, setHide] = useKept(`${keep} map hide`, true);
  const [bulk, setBulk] = useKept(`${keep} map bulk`, false);
  /** The files of the tile that joins the small ones, once it was opened. */
  const [only, setOnly] = useState<Set<string> | null>(null);
  const [more, setMore] = useState(false);
  const files = useMemo(() => churn.files.filter(file => !(hide && matchesAny(preferences.routine, file.path))), [churn, hide, preferences.routine]);
  const tiles = useMemo(() => joinSmall(tilesOf(files.filter(({ path }) => !only || only.has(path)).map(file => ({ file, lines: file.added + file.removed - (bulk ? 0 : file.bulk) })), folder)), [files, bulk, folder, only]);
  const moved = files.filter(file => file.bulk > 0 && isIn(file.path, folder));
  const again = useMemo(() => backAndForth(files).filter(file => isIn(file.path, folder)), [files, folder]);
  const shown = more || again.length <= FILES_SHOWN + 1 ? again : again.slice(0, FILES_SHOWN);
  const go = (path: string) => { setFolder(path); setOnly(null); setMore(false); };
  const steps = folder.split('/').filter(Boolean);

  return <>
    <div className="map-bar">
      <nav className="crumbs" aria-label={t('map.where')}>
        {['', ...steps].map((name, n) => { const path = steps.slice(0, n).join('/'); return <button key={path} type="button" aria-current={(path === folder && !only) || undefined} onClick={() => go(path)}>{n ? name : t('recent.topFolder')}</button>; })}
        {only && <button type="button" aria-current>{t('map.rest', { count: only.size, formatted: number(only.size) })}</button>}
      </nav>
      <Checkbox checked={hide} onChange={setHide}>{t('map.hideRoutine')}</Checkbox>
    </div>
    {churn.cut && <Message tone="note">{t('map.cut')}</Message>}
    <div className="map-page">
      <section className="map-side">
        {tiles.length ? <Tiles {...{ tiles, unseen, selection }} onOpen={tile => { if (tile.kind === 'rest') setOnly(new Set(tile.files.map(({ file }) => file.path))); else if (tile.kind === 'folder') go(tile.path); else onSelect(select(tile.files[0].file)); }} /> : <Message>{t('map.empty')}</Message>}
        <p className="map-legend"><span><i aria-hidden="true" />{t('map.unseen')}</span><span>{t('map.area')}</span></p>
        {moved.length > 0 && <p className="map-legend"><span>{t(bulk ? 'map.bulkShown' : 'map.bulk', { count: moved.length, formatted: number(moved.length), lines: number(moved.reduce((sum, file) => sum + file.bulk, 0)) })} <button type="button" className="link" onClick={() => setBulk(!bulk)}>{t(bulk ? 'map.bulkHide' : 'map.bulkShow')}</button></span></p>}
      </section>
      <section className="again">
        <h3>{t('map.again')}</h3><p>{t('map.againHint')}</p>
        {!again.length && <p>{t('map.againNone')}</p>}
        <ul>{shown.map(file => <li key={file.path} className="row"><button type="button" className="row-main" tabIndex={0} aria-current={selection?.path === file.path || undefined} onClick={() => onSelect(select(file))}>
          <FileName path={file.path} within={folder} /><span className="again-count">{t('map.againCount', { count: file.again, formatted: number(file.again), commits: t('summary.commits', { count: file.againCommits }) })}</span></button></li>)}</ul>
        {again.length > shown.length && <button type="button" className="link" onClick={() => setMore(true)}>{t('showMore', { count: again.length - shown.length })}</button>}
      </section>
    </div>
  </>;
}

function Tiles({ tiles, unseen, selection, onOpen }: { tiles: Tile[]; unseen: Set<string>; selection: Selection | null; onOpen: (tile: Tile) => void }) {
  const { t } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    setWidth(box.current!.clientWidth);
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);
  const places = useMemo(() => width ? placeTiles(tiles.map(tile => tile.lines), width, HEIGHT) : [], [tiles, width]);

  return <div ref={box} className="map" style={{ height: HEIGHT }}>{places.map((place, n) => {
    const tile = tiles[n];
    const news = tile.files.filter(({ file }) => unseen.has(file.path)).length;
    const added = tile.files.reduce((sum, { file }) => sum + file.added, 0), removed = tile.files.reduce((sum, { file }) => sum + file.removed, 0);
    const name = tile.kind === 'rest' ? t('map.rest', { count: tile.files.length, formatted: number(tile.files.length) }) : tile.label;
    const about = [tile.kind === 'rest' ? name : tile.path, t('map.lines', { count: tile.lines, formatted: number(tile.lines) }), `+${number(added)} −${number(removed)}`,
      tile.kind === 'folder' && t('news.files', { count: tile.files.length }), tile.kind === 'file' && tile.files[0].file.gone && t('status.deleted'), news > 0 && t('map.unseenFiles', { count: news })].filter(Boolean).join(', ');
    // Many folders have the same name, so where there is room it says where this one lies.
    const inFolder = splitPath(tile.path).folder.slice(0, -1);
    const readable = place.width > 44 && place.height > 24;
    const props = { className: `tile is-${tile.kind} ${news ? 'is-new' : ''} ${readable ? '' : 'is-tiny'}`, title: about, style: { ...place } };
    const text = readable && <><span className="tile-name">{name}</span>{place.height > 44 && <span className="tile-lines">{number(tile.lines)}</span>}{place.height > 62 && place.width > 70 && inFolder && <span className="tile-folder"><bdi>{inFolder}</bdi></span>}</>;
    return <button key={tile.path || 'rest'} type="button" {...props} data-path={tile.path} aria-label={about} aria-current={(tile.kind === 'file' && selection?.path === tile.path) || undefined} onClick={() => onOpen(tile)}>{text}</button>;
  })}</div>;
}
