import { useTranslation } from 'react-i18next';
import { splitPath } from '../lib/format.ts';
import type { Status } from '../lib/types.ts';

/** The name first and readable; the folder after it. If space is tight it is cut at its beginning, because the last part tells files apart. `within`: the folder that is clear from the place it is shown in. */
export function FileName({ path, within }: { path: string; within?: string }) {
  const { folder, name } = splitPath(path);
  const full = folder.slice(0, -1);
  const shown = full === within ? '' : within && full.startsWith(`${within}/`) ? full.slice(within.length + 1) : full;
  return <span className="file-name" title={path} data-path={path}><span className="name">{name}</span>{shown && <span className="folder"><bdi>{shown}</bdi></span>}</span>;
}

export function StatusTag({ status, undone = false }: { status: Status; undone?: boolean }) {
  const { t } = useTranslation();
  if (undone) return <span className="tag is-open" title={t('undone.note')}>{t('undone.tag')}</span>;
  // "Changed" is the normal case and needs no label.
  return status === 'modified' ? null : <span className={`tag is-${status}`}>{t(`status.${status}`)}</span>;
}
