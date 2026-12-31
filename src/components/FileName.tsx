import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { splitPath } from '../lib/format.ts';
import type { Change } from '../lib/types.ts';
import { Cut } from './Cut.tsx';

/** So many characters of a folder say something. */
const FOLDER_ROOM = 8;

/** The name first and readable; the folder after it. If space is tight it is cut at its beginning, because the last part tells files apart. `within`: the folder that is clear from the place it is shown in. */
export function FileName({ path, within }: { path: string; within?: string }) {
  const { folder, name } = splitPath(path);
  const full = folder.slice(0, -1);
  const shown = full === within ? '' : within && full.startsWith(`${within}/`) ? full.slice(within.length + 1) : full;
  return <span className="file-name" title={path} data-path={path}><span className="name"><Cut text={name} end={8} /></span>{shown && <span className="folder" style={{ '--room': `${Math.min(FOLDER_ROOM, shown.length)}ch` } as CSSProperties}><bdi>{shown}</bdi></span>}</span>;
}

type State = Pick<Change, 'status'> & Partial<Pick<Change, 'undone' | 'brief'>>;

/** What is rare and needs a look is written out; a letter would be missed or misread. */
export function StatusTag({ status, undone }: State) {
  const { t } = useTranslation();
  if (undone) return <span className="tag is-open" title={t('undone.note')}>{t('undone.tag')}</span>;
  return status === 'conflict' ? <span className="tag is-conflict">{t('status.conflict')}</span> : null;
}

/** "Changed" is the normal case and has no letter. */
const LETTERS = { added: 'A', untracked: 'A', deleted: 'D', renamed: 'R', modified: '', conflict: '' } as const;
const letterOf = ({ status, undone, brief }: State) => undone ? '' : brief ? 'AD' : LETTERS[status];

/** At the end of a row, as in Visual Studio Code. It keeps its place when it is empty, so that all letters are in one column. */
export function StatusLetter(state: State) {
  const { t } = useTranslation();
  const letter = letterOf(state);
  if (!letter) return <span className="letter" aria-hidden="true" />;
  const label = t(`letter.${letter}`);
  return <span className={`letter is-${letter}`} role="img" aria-label={label} title={label}>{letter}</span>;
}

/** Colours the name of a file that came or went. */
export const nameClass = (state: State) => ({ A: 'is-new', D: 'is-gone', AD: 'is-gone', R: '', '': '' })[letterOf(state)];
