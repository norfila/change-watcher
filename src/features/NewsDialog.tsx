import { useTranslation } from 'react-i18next';
import { Button, Checkbox } from '../components/Controls.tsx';
import { Dialog } from '../components/Dialog.tsx';
import type { Project } from '../lib/types.ts';

/** Which projects the news page shows. A click counts at once, so there is nothing to save. */
export function NewsDialog({ projects, onChange, onClose }: { projects: Project[]; onChange: (id: string, hidden: boolean) => void; onClose: () => void }) {
  const { t } = useTranslation();
  return <Dialog title={t('newsChoice.title')} onClose={onClose}>
    <header><h2>{t('newsChoice.title')}</h2></header>
    <ul className="news-choice">{projects.map(({ id, name, newsHidden }) => <li key={id}><Checkbox checked={!newsHidden} onChange={shown => onChange(id, !shown)}><span>{name}</span></Checkbox></li>)}</ul>
    <p className="news-choice-hint">{t('newsChoice.hint')}</p>
    <footer><Button primary onClick={onClose}>{t('newsChoice.done')}</Button></footer>
  </Dialog>;
}
