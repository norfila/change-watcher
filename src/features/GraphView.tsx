import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Cloud, Eye, GitBranch, MapPin, Tag } from 'lucide-react';
import { Button, Loading, Message } from '../components/Controls.tsx';
import { backend } from '../lib/backend.ts';
import { dateTime } from '../lib/format.ts';
import { drawGraph } from '../lib/graph.ts';
import type { GraphRow, Piece } from '../lib/graph.ts';
import { useStops } from '../lib/shortcuts.ts';
import type { GraphNode } from '../lib/types.ts';
import { useLoad } from '../lib/useLoad.ts';
import { CommitDialog } from './CommitDialog.tsx';
import { useWho } from './RecentView.tsx';
import './graph.css';

const ROWS_AT_ONCE = 300;
const OPEN = 'uncommitted';
const HEIGHT = 30, GAP = 14;
const LABEL_ICONS = { head: MapPin, branch: GitBranch, remote: Cloud, tag: Tag };

interface Props { projectId: string; refresh: number; uncommitted: number; lastLook: string | null }

/** Every commit on every branch, with the lines between them. */
export function GraphView({ projectId, refresh, uncommitted, lastLook }: Props) {
  const { t } = useTranslation();
  const list = useRef<HTMLDivElement>(null);
  const [limit, setLimit] = useState(ROWS_AT_ONCE);
  const [details, setDetails] = useState<GraphNode | null>(null);
  const { data, error } = useLoad(() => backend.graph(projectId), `${refresh}`, projectId, 'graph');
  const { nodes, rows, columns } = useMemo(() => {
    const open: GraphNode[] = data && uncommitted > 0 ? [{ id: OPEN, parents: data.head ? [data.head] : [], time: 0, subject: '', author: '', helpers: [], labels: [] }] : [];
    const nodes = [...open, ...data?.nodes ?? []];
    return { nodes, ...drawGraph(nodes, OPEN) };
  }, [data, uncommitted]);
  useStops(list);

  if (error) return <Message tone="error">{t(`error.${error}`)}</Message>;
  if (!data) return <Loading />;
  if (!nodes.length) return <Message>{t('graph.empty')}</Message>;
  const width = columns * GAP + 8;
  return <div ref={list}>
    <ol className="graph">{nodes.slice(0, limit).map((node, index) => <li key={node.id}>
      {node.id === OPEN
        ? <div className="graph-row is-open"><Lines row={rows[index]} width={width} kind="open" /><span className="graph-text">{t('graph.open', { count: uncommitted })}</span></div>
        : <CommitRow node={node} row={rows[index]} width={width} seen={node.id === lastLook} onOpen={() => setDetails(node)} />}
    </li>)}</ol>
    {nodes.length > limit ? <Button onClick={() => setLimit(limit + ROWS_AT_ONCE)}>{t('showMore', { count: Math.min(ROWS_AT_ONCE, nodes.length - limit) })}</Button>
      : data.cut && <Message tone="note">{t('recent.cut', { count: data.nodes.length })}</Message>}
    {details && <CommitDialog projectId={projectId} commit={details.id} subject={details.subject} onClose={() => setDetails(null)} />}
  </div>;
}

function CommitRow({ node, row, width, seen, onOpen }: { node: GraphNode; row: GraphRow; width: number; seen: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const merge = node.parents.length > 1;
  const who = useWho()(node);
  const when = dateTime(node.time);
  return <button type="button" className="graph-row" data-stop tabIndex={0} onClick={onOpen} title={[node.subject, `${when} · ${who}`, node.id.slice(0, 7)].join('\n')}>
    <Lines row={row} width={width} kind={merge ? 'merge' : 'commit'} />
    <span className="graph-text">
      {node.labels.map(({ kind, name, current }) => {
        const Icon = LABEL_ICONS[kind];
        return <span key={`${kind} ${name}`} className={`graph-label is-line-${row.color} ${current ? 'is-current' : ''}`} title={t(current ? 'graph.current' : `graph.${kind}`, { name })}><Icon size={12} aria-hidden="true" />{name}</span>;
      })}
      {seen && <span className="graph-label is-seen"><Eye size={12} aria-hidden="true" />{t('compare.seen')}</span>}
      <span className="graph-subject">{node.subject}</span>
      {merge && <span className="sr-only">{t('recent.merge')}</span>}
    </span>
    <span className="graph-who">{who}</span>
    <time>{when}</time>
  </button>;
}

const x = (column: number) => column * GAP + GAP / 2 + 4;
const middle = HEIGHT / 2;

function pathOf({ from, to, part }: Piece) {
  const [top, bottom] = part === 'top' ? [0, middle] : part === 'bottom' ? [middle, HEIGHT] : [0, HEIGHT];
  const bend = (top + bottom) / 2;
  return from === to ? `M${x(from)} ${top}V${bottom}` : `M${x(from)} ${top}C${x(from)} ${bend} ${x(to)} ${bend} ${x(to)} ${bottom}`;
}

const Lines = ({ row, width, kind }: { row: GraphRow; width: number; kind: 'commit' | 'merge' | 'open' }) =>
  <svg className="graph-lines" width={width} height={HEIGHT} aria-hidden="true">
    {row.pieces.map((piece, index) => <path key={index} className={`is-line-${piece.color} ${piece.open ? 'is-open' : ''}`} d={pathOf(piece)} />)}
    <circle className={`is-line-${row.color} is-${kind}`} cx={x(row.column)} cy={middle} r={kind === 'commit' ? 4.5 : 4} />
  </svg>;
