import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { Message } from '../components/Controls.tsx';
import { FileName, StatusTag } from '../components/FileName.tsx';
import { day, number, time } from '../lib/format.ts';
import { groupIntoBlocks, type Block } from '../lib/history.ts';
import type { Commit, Recent } from '../lib/types.ts';
import type { Select, Selection } from './selection.ts';

const FILES_SHOWN = 100;

interface Props { selection: Selection | null; onSelect: Select }

export function RecentView({ recent, ...props }: Props & { recent: Recent }) {
  const { t } = useTranslation();
  const blocks = useMemo(() => groupIntoBlocks(recent.commits), [recent]);
  if (!blocks.length) return <Message>{t('recent.empty')}</Message>;
  let last = '';
  return <>
    {recent.cut && <Message tone="note">{t('recent.cut', { count: recent.commits.length })}</Message>}
    {blocks.map(block => {
      const label = day(block.to);
      const heading = label !== last && <h3 className="day">{label}</h3>;
      last = label;
      return <div key={block.key}>{heading}<BlockCard block={block} {...props} /></div>;
    })}
  </>;
}

function BlockCard({ block, ...props }: Props & { block: Block }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const from = time(block.from), to = time(block.to);
  return <section className="block">
    <button type="button" className="block-head" aria-expanded={open} onClick={() => setOpen(!open)}>
      <ChevronRight size={14} aria-hidden="true" />
      <span className="block-text">
        <span className="block-title">{block.area || t('recent.topFolder')}</span>
        <span className="block-subject">{block.commits[0].subject}</span>
      </span>
      <span className="block-facts"><span>{from === to ? to : `${from} – ${to}`}</span><span>{t('summary.commits', { count: block.commits.length })}</span></span>
    </button>
    {open && <ol>{block.commits.map(commit => <CommitItem key={commit.id} commit={commit} {...props} />)}</ol>}
  </section>;
}

function CommitItem({ commit, selection, onSelect }: Props & { commit: Commit }) {
  const { t } = useTranslation();
  return <li className="commit">
    <p className="commit-subject">{commit.subject}{commit.merge && <span className="tag">{t('recent.merge')}</span>}</p>
    <p className="commit-facts">{time(commit.time)} · {commit.author}{commit.helpers.length > 0 && ` ${t('recent.with', { names: commit.helpers.join(', ') })}`}</p>
    <ul>{commit.files.slice(0, FILES_SHOWN).map(file => <li key={file.path} className="row">
      <button type="button" className="row-main" aria-current={(selection?.path === file.path && selection.origin.kind === 'commit' && selection.origin.id === commit.id) || undefined}
        onClick={() => onSelect({ path: file.path, oldPath: file.oldPath, origin: { kind: 'commit', id: commit.id, subject: commit.subject } })}>
        <FileName path={file.path} /><StatusTag status={file.status} />
      </button>
    </li>)}</ul>
    {commit.fileCount > FILES_SHOWN && <p className="commit-facts">{t('recent.more', { count: commit.fileCount - FILES_SHOWN, formatted: number(commit.fileCount) })}</p>}
  </li>;
}
