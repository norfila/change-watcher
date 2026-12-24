import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { IconButton } from '../components/Controls.tsx';
import { Dialog } from '../components/Dialog.tsx';

const KEYS = ['move', 'fold', 'seen', 'step', 'commit', 'scroll', 'star', 'pin', 'filter', 'menu', 'close', 'undo', 'help'] as const;

export function KeysDialog({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  return <Dialog title={t('keys.title')} onClose={onClose}>
    <header><h2>{t('keys.title')}</h2><IconButton label={t('close')} onClick={onClose}><X size={16} /></IconButton></header>
    <dl className="keys">{KEYS.map(name => <div key={name}>
      <dt>{t(`keys.${name}.keys`).split(' | ').map(key => <kbd key={key}>{key}</kbd>)}</dt><dd>{t(`keys.${name}.text`)}</dd>
    </div>)}</dl>
    <p className="message note">{t('keys.noMarkAll')}</p>
  </Dialog>;
}
