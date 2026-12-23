import { useTranslation } from 'react-i18next';
import { number } from '../lib/format.ts';
import type { LineCount } from '../lib/types.ts';

/** A reworded line counts as one removed and one added, as in Git. */
export function LineCounts({ added, removed }: LineCount) {
  const { t } = useTranslation();
  return <span className="line-counts" title={t('lines', { added: number(added), removed: number(removed) })}>
    <span className={added ? 'is-added' : ''}>+{number(added)}</span><span className={removed ? 'is-removed' : ''}>−{number(removed)}</span>
  </span>;
}
