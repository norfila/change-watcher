import { useTranslation } from 'react-i18next';
import { splitPath } from '../lib/format.ts';
import type { Status } from '../lib/types.ts';

/** The name first and readable; the folder after it, shortened if space is tight. */
export function FileName({ path }: { path: string }) {
  const { folder, name } = splitPath(path);
  return <span className="file-name" title={path}><span className="name">{name}</span>{folder && <span className="folder">{folder.slice(0, -1)}</span>}</span>;
}

export function StatusTag({ status, undone = false }: { status: Status; undone?: boolean }) {
  const { t } = useTranslation();
  if (undone) return <span className="tag is-open" title={t('undone.note')}>{t('undone.tag')}</span>;
  // "Changed" is the normal case and needs no label.
  return status === 'modified' ? null : <span className={`tag is-${status}`}>{t(`status.${status}`)}</span>;
}
