import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, X } from 'lucide-react';
import { IconButton, Loading, Message } from '../components/Controls.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { FileName, StatusLetter, StatusTag } from '../components/FileName.tsx';
import { backend } from '../lib/backend.ts';
import { day, number, time } from '../lib/format.ts';
import type { FileTouch } from '../lib/types.ts';
import { useLoad } from '../lib/useLoad.ts';
import { Rows, isProse } from './Rows.tsx';
import { useWho } from './RecentView.tsx';

const FILES_SHOWN = 100;

/** Everything about one commit. It lies over the page, so that closing it leads back to the same place. */
export function CommitDialog({ projectId, commit, subject, path, onClose }: { projectId: string; commit: string; subject: string; path?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const who = useWho();
  const { data, error } = useLoad(() => backend.commit(projectId, commit), commit, commit);
  // The file one comes from is at the top.
  const files = useMemo(() => data ? [...data.files.filter(file => file.path === path), ...data.files.filter(file => file.path !== path)] : [], [data, path]);
  return <Dialog title={subject} onClose={onClose} className="is-commit">
    <header><h2>{subject}</h2><IconButton label={t('close')} onClick={onClose}><X size={16} /></IconButton></header>
    {error ? <Message tone="error">{t(`error.${error}`)}</Message> : !data ? <Loading /> : <div data-project={projectId}>
      <p className="facts"><span>{day(data.time)}, {time(data.time)}</span><span>{who(data)}</span><span className="commit-id">{data.id.slice(0, 7)}</span></p>
      {data.message && <p className="commit-message">{data.message}</p>}
      {data.merge && <Message>{t('commit.merge')}</Message>}
      <h3>{t('summary.files', { count: data.fileCount })}</h3>
      <ul className="commit-files">{files.slice(0, FILES_SHOWN).map(file => <CommitFile key={file.path} {...{ projectId, commit, file }} first={file.path === path} />)}</ul>
      {data.fileCount > FILES_SHOWN && <p className="facts">{t('recent.more', { count: data.fileCount - FILES_SHOWN, formatted: number(data.fileCount) })}</p>}
    </div>}
  </Dialog>;
}

function CommitFile({ projectId, commit, file, first }: { projectId: string; commit: string; file: FileTouch; first: boolean }) {
  const [open, setOpen] = useState(first);
  return <li>
    <button type="button" className="commit-file" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight size={14} aria-hidden="true" /><FileName path={file.path} /><StatusTag {...file} /><StatusLetter {...file} /></button>
    {open && <CommitFileText {...{ projectId, commit, file }} />}
  </li>;
}

function CommitFileText({ projectId, commit, file }: { projectId: string; commit: string; file: FileTouch }) {
  const { t } = useTranslation();
  const { data, error } = useLoad(() => backend.compare(projectId, { rev: { kind: 'before', id: commit }, path: file.oldPath ?? file.path }, { rev: { kind: 'commit', id: commit }, path: file.path }), commit, commit);
  if (error) return <Message tone="error">{t(`error.${error}`)}</Message>;
  if (!data) return <Loading />;
  return data.kind === 'text' ? <div className="commit-file-text"><Rows rows={data.rows} prose={isProse(file.path)} titles={null} origins={null} /></div> : <Message>{t(`compare.${data.kind}`)}</Message>;
}
