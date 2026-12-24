/** Colours for the lines; `graph.css` has as many. */
export const LINE_COLORS = 5;

/** A piece of a line in one row: from the top to the commit, from the commit to the bottom, or past it. */
export interface Piece { from: number; to: number; part: 'top' | 'bottom' | 'full'; color: number; open: boolean }
export interface GraphRow { column: number; color: number; pieces: Piece[] }

interface Lane { id: string; color: number; open: boolean }

/**
 * Gives each commit a column and draws the lines to its parents. Every commit has to stand before its
 * parents. A line keeps its column and colour until it reaches the commit it leads to. `openId` is the
 * row for uncommitted work.
 */
export function drawGraph(nodes: { id: string; parents: string[] }[], openId?: string): { rows: GraphRow[]; columns: number } {
  const lanes: (Lane | null)[] = [];
  let columns = 0;
  const free = () => { const at = lanes.indexOf(null); return at < 0 ? lanes.length : at; };
  const color = () => {
    const used = lanes.map(lane => lane?.color);
    for (let n = 0; n < LINE_COLORS; n += 1) if (!used.includes(n)) return n;
    return lanes.length % LINE_COLORS;
  };
  const rows = nodes.map(({ id, parents }) => {
    const pieces: Piece[] = [];
    let column = lanes.findIndex(lane => lane?.id === id);
    const own = lanes[column]?.open ? undefined : lanes[column]?.color;
    if (column < 0) column = free();
    lanes.forEach((lane, at) => {
      if (!lane) return;
      const ends = lane.id === id;
      pieces.push({ from: at, to: ends ? column : at, part: ends ? 'top' : 'full', color: lane.color, open: lane.open });
      if (ends) lanes[at] = null;
    });
    const mine = own ?? color();
    [...new Set(parents)].forEach((parent, index) => {
      // The first parent goes on in the same column, even if another line leads there too; they meet at the commit.
      let to = index === 0 ? column : lanes.findIndex(lane => lane?.id === parent);
      if (index === 0) lanes[column] = { id: parent, color: mine, open: id === openId };
      else if (to < 0) { const next = color(); to = free(); lanes[to] = { id: parent, color: next, open: false }; }
      pieces.push({ from: column, to, part: 'bottom', color: lanes[to]!.color, open: lanes[to]!.open });
    });
    columns = Math.max(columns, column + 1, lanes.length);
    while (lanes.length && !lanes.at(-1)) lanes.pop();
    return { column, color: mine, pieces };
  });
  return { rows, columns };
}
