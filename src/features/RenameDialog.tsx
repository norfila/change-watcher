import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components/Controls.tsx';
import { Dialog } from '../components/Dialog.tsx';
import type { Project } from '../lib/types.ts';

/** As long as the Rust side keeps it. */
const NAME_LENGTH = 80;

/** Changes the name in this app only. */
export function RenameDialog({ project, onSave, onClose }: { project: Project; onSave: (name: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [name, setName] = useState(project.name);
  const folder = project.path.split(/[\\/]/).filter(Boolean).at(-1) ?? project.path;
  return <Dialog title={t('rename.title')} onClose={onClose} changed={name !== project.name}>
    <header><h2>{t('rename.title')}</h2></header>
    <form onSubmit={event => { event.preventDefault(); onSave(name.trim()); }}>
      <label className="field"><span>{t('rename.name')}</span>
        <input type="text" data-autofocus value={name} maxLength={NAME_LENGTH} placeholder={folder} onFocus={event => event.target.select()} onChange={event => setName(event.target.value)} />
        <small>{t('rename.hint', { folder })}</small></label>
      <footer><Button onClick={onClose}>{t('cancel')}</Button><Button primary type="submit">{t('rename.save')}</Button></footer>
    </form>
  </Dialog>;
}
