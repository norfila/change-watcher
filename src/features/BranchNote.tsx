import { useTranslation } from 'react-i18next';
import { Button } from '../components/Controls.tsx';
import { dateTime } from '../lib/format.ts';
import type { BranchWork } from '../lib/types.ts';

/** Says what is compared while another branch is shown. */
export function BranchNote({ branch, here, work, onBack }: { branch: string; here: string; work: BranchWork; onBack: () => void }) {
  const { t } = useTranslation();
  const names = { branch, here };
  return <div className="message note branch-note">
    <p>{work.split === null ? t('branch.apart', names)
      : work.commits === 0 ? t('branch.merged', names)
      : t('branch.note', { ...names, date: dateTime(work.split) })}
      {work.split !== null && work.behind > 0 && ` ${t('branch.behind', { ...names, count: work.behind })}`}
      {work.commits > 0 && !work.changes.length && ` ${t('branch.empty')}`}</p>
    <Button onClick={onBack}>{t('branch.back', names)}</Button>
  </div>;
}
