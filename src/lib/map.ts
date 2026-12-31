import type { FileChurn } from './types.ts';

/** A file with the number of lines that count on the map. */
export interface Sized { file: FileChurn; lines: number }
/** `rest`: many small ones that would be too small to see. */
export interface Tile { kind: 'file' | 'folder' | 'rest'; path: string; label: string; lines: number; files: Sized[] }
export interface Place { left: number; top: number; width: number; height: number }

const TILES_WHEN_SPLIT = 40;
const TILES_AT_MOST = 60;
/** A folder with more than this part of all lines is split if there is room. */
const LARGE = 0.1;

const sum = (files: Sized[]) => files.reduce((total, { lines }) => total + lines, 0);
const folderOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const isIn = (path: string, folder: string) => !folder || path.startsWith(`${folder}/`);

/** The deepest folder that holds all of them. */
function commonFolder(files: Sized[]): string {
  let folder = folderOf(files[0].file.path);
  for (const { file } of files) while (!isIn(file.path, folder)) folder = folderOf(folder);
  return folder;
}

/** `test/…/icons`: where a path begins and ends. */
const brief = (parts: string[]) => parts.length > 2 ? `${parts[0]}/…/${parts.at(-1)}` : parts.join('/');

function inside(files: Sized[], folder: string): Tile[] {
  const start = folder ? folder.length + 1 : 0;
  return [...Map.groupBy(files, ({ file: { path } }) => { const end = path.indexOf('/', start); return end < 0 ? path : path.slice(0, end + 1); })]
    .map(([key, files]) => {
      const path = key.endsWith('/') ? commonFolder(files) : key;
      return { kind: path === key ? 'file' : 'folder', path, label: brief(path.slice(start).split('/')), lines: sum(files), files };
    });
}

/** What to draw for a folder, largest first. Large folders give way to what they hold, so that one of them doesn't fill the map. */
export function tilesOf(all: Sized[], folder: string): Tile[] {
  const files = all.filter(({ file, lines }) => lines > 0 && isIn(file.path, folder));
  if (!files.length) return [];
  const total = sum(files);
  const bySize = (a: Tile, b: Tile) => b.lines - a.lines || a.path.localeCompare(b.path);
  let tiles = inside(files, commonFolder(files)).sort(bySize);
  for (;;) {
    const split = tiles.filter(tile => tile.kind === 'folder' && tile.lines > total * LARGE)
      .map(tile => ({ tile, parts: inside(tile.files, tile.path) })).find(({ parts }) => tiles.length - 1 + parts.length <= TILES_WHEN_SPLIT);
    if (!split) break;
    tiles = [...tiles.filter(tile => tile !== split.tile), ...split.parts].sort(bySize);
  }
  if (tiles.length > TILES_AT_MOST) {
    const small = tiles.slice(TILES_AT_MOST - 1).flatMap(tile => tile.files);
    tiles = [...tiles.slice(0, TILES_AT_MOST - 1), { kind: 'rest', path: '', label: '', lines: sum(small), files: small }];
  }
  return tiles.map(tile => ({ ...tile, label: labelOf(tile, tiles) }));
}

const OWN_TILES = 12;
/** A tile below this part of the area has no room for its name. */
const READABLE = 0.011;
/** Joins the tiles that are too small for a name. The largest ones keep their own, however small they are. */
export function joinSmall(tiles: Tile[]): Tile[] {
  const total = tiles.reduce((sum, { lines }) => sum + lines, 0);
  const own = tiles.filter((tile, n) => tile.kind !== 'rest' && (n < OWN_TILES || tile.lines >= total * READABLE));
  const small = tiles.filter(tile => !own.includes(tile)).flatMap(tile => tile.files);
  return small.length < 2 ? tiles : [...own, { kind: 'rest', path: '', label: '', lines: sum(small), files: small }];
}

/** The name within the folder it was taken from; where several are called the same, with the first part that tells them apart. */
function labelOf({ path, kind, label }: Tile, tiles: Tile[]): string {
  const parts = path.split('/');
  const others = tiles.filter(tile => tile.kind !== 'rest' && tile.path !== path && tile.label === label).map(tile => tile.path.split('/'));
  if (kind === 'rest' || !others.length) return label;
  const at = parts.findIndex((part, n) => n < parts.length - 1 && others.every(other => other[n] !== part));
  return at < 0 ? path : brief(parts.slice(at));
}

/** Places areas of the given sizes, largest first, in a rectangle, each as close to a square as possible ("squarified treemap"). */
export function placeTiles(sizes: number[], width: number, height: number): Place[] {
  const places: Place[] = [];
  const scale = width * height / sizes.reduce((a, b) => a + b, 0);
  const areas = sizes.map(size => size * scale);
  let left = 0, top = 0, w = width, h = height;
  /** The longest side ratio in a row along the shorter side. */
  const worst = (row: number[], side: number) => { const total = row.reduce((a, b) => a + b, 0); return Math.max(side ** 2 * Math.max(...row) / total ** 2, total ** 2 / (side ** 2 * Math.min(...row))); };
  for (let from = 0; from < areas.length;) {
    const side = Math.min(w, h);
    let to = from + 1;
    while (to < areas.length && worst(areas.slice(from, to + 1), side) <= worst(areas.slice(from, to), side)) to += 1;
    const row = areas.slice(from, to), thick = row.reduce((a, b) => a + b, 0) / side;
    let along = 0;
    for (const area of row) {
      const long = area / thick;
      places.push(w >= h ? { left, top: top + along, width: thick, height: long } : { left: left + along, top, width: long, height: thick });
      along += long;
    }
    if (w >= h) { left += thick; w -= thick; } else { top += thick; h -= thick; }
    from = to;
  }
  return places;
}

/** Fewer than this is ordinary work. */
const TIMES = 3, LINES = 10;
/** Files whose own new lines keep being replaced, the most replaced lines first. */
export const backAndForth = (files: FileChurn[]) =>
  files.filter(file => !file.gone && file.againCommits >= TIMES && file.again >= LINES).sort((a, b) => b.again - a.again || a.path.localeCompare(b.path));
