import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, FileText } from 'lucide-react';
import { Message } from '../components/Controls.tsx';
import { FileName, StatusLetter, StatusTag } from '../components/FileName.tsx';
import { day, number, time } from '../lib/format.ts';
import { groupIntoBlocks, type Block } from '../lib/history.ts';
import { useKept } from '../lib/kept.ts';
import { shortSubject } from '../lib/news.ts';
import type { Commit, Recent } from '../lib/types.ts';
import { CommitDialog } from './CommitDialog.tsx';
import type { Select, Selection } from './selection.ts';

const FILES_SHOWN = 100;

interface Props { keep: string; projectId: string; selection: Selection | null; onSelect: Select }

/** Commits, joined by folder and time. */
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

/** Who made a commit, in one line. */
export const useWho = () => {
  const { t } = useTranslation();
  return (commit: Pick<Commit, 'author' | 'helpers'>) => commit.author + (commit.helpers.length ? ` ${t('recent.with', { names: commit.helpers.join(', ') })}` : '');
};

function BlockCard({ block, keep, ...props }: Props & { block: Block }) {
  const { t } = useTranslation();
  const who = useWho();
  const [open, setOpen] = useKept(`${keep} ${block.key}`, false);
  const from = time(block.from), to = time(block.to);
  // The same for every commit is said once, at the top.
  const everyone = new Set(block.commits.map(who));
  const same = everyone.size === 1;
  return <section className="block">
    <button type="button" className="block-head" aria-expanded={open} onClick={() => setOpen(!open)}>
      <ChevronRight size={14} aria-hidden="true" />
      <span className="block-text">
        <span className="block-title">{block.area || t('recent.topFolder')}</span>
        <span className="block-subject">{!open ? shortSubject(block.commits[0].subject, block.area) : [...everyone].join('; ')}</span>
      </span>
      <span className="block-facts"><span>{from === to ? to : `${from} – ${to}`}</span><span>{t('summary.commits', { count: block.commits.length })}</span></span>
    </button>
    {open && <ol>{block.commits.map(commit => <CommitItem key={commit.id} commit={commit} area={block.area} who={same ? null : who(commit)} {...props} />)}</ol>}
  </section>;
}

function CommitItem({ projectId, commit, area, who, selection, onSelect }: Omit<Props, 'keep'> & { commit: Commit; area: string; who: string | null }) {
  const { t } = useTranslation();
  const [details, setDetails] = useState(false);
  return <li className="commit">
    <span className="commit-time">{time(commit.time)}</span>
    <div className="commit-text">
      <p className="commit-subject"><button type="button" className="subject" title={commit.subject} onClick={() => setDetails(true)}>{shortSubject(commit.subject, area)}</button>{commit.merge && <span className="tag">{t('recent.merge')}</span>}</p>
      {who && <p className="commit-facts">{who}</p>}
      <ul>{commit.files.slice(0, FILES_SHOWN).map(file => <li key={file.path} className="row">
        <button type="button" className="row-main" tabIndex={0} aria-current={(selection?.path === file.path && selection.origin.kind === 'commit' && selection.origin.id === commit.id) || undefined}
          onClick={() => onSelect({ path: file.path, oldPath: file.oldPath, origin: { kind: 'commit', id: commit.id, subject: commit.subject } })}>
          <FileText size={13} aria-hidden="true" /><FileName path={file.path} within={area} /><StatusTag {...file} /><StatusLetter {...file} />
        </button>
      </li>)}</ul>
      {commit.fileCount > FILES_SHOWN && <p className="commit-facts">{t('recent.more', { count: commit.fileCount - FILES_SHOWN, formatted: number(commit.fileCount) })}</p>}
      {details && <CommitDialog projectId={projectId} commit={commit.id} subject={commit.subject} onClose={() => setDetails(false)} />}
    </div>
  </li>;
}
