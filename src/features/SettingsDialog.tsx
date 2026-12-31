import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { X } from 'lucide-react';
import { Button, Checkbox, IconButton } from '../components/Controls.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Select } from '../components/Select.tsx';
import { languages } from '../i18n/index.ts';
import type { Preferences } from '../lib/types.ts';

const lines = (text: string) => text.split('\n').map(line => line.trim()).filter(Boolean);

export function SettingsDialog({ preferences, onSave, onClose }: { preferences: Preferences; onSave: (preferences: Preferences) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [language, setLanguage] = useState(preferences.language);
  const [theme, setTheme] = useState(preferences.theme);
  const [colorNames, setColorNames] = useState(preferences.colorNames);
  const [hideZeros, setHideZeros] = useState(preferences.hideZeros);
  const [watched, setWatched] = useState(preferences.watched.join('\n'));
  const [routine, setRoutine] = useState(preferences.routine.join('\n'));
  const [reports, setReports] = useState(preferences.reports.join('\n'));
  const system = { value: 'system', label: t('prefs.system') };
  const ownName = (code: string) => { const name = new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code; return name[0].toLocaleUpperCase(code) + name.slice(1); };
  const next = { ...preferences, language, theme, colorNames, hideZeros, watched: lines(watched), routine: lines(routine), reports: lines(reports) };
  return <Dialog title={t('settings')} onClose={onClose} changed={JSON.stringify(next) !== JSON.stringify(preferences)}>
    <header><h2>{t('settings')}</h2><IconButton label={t('close')} data-close><X size={16} /></IconButton></header>
    <div className="fields">
      <div className="field is-inline"><span>{t('prefs.language')}</span><Select label={t('prefs.language')} value={language} onChange={setLanguage} options={[system, ...languages.map(code => ({ value: code, label: ownName(code) }))]} /></div>
      <div className="field is-inline"><span>{t('prefs.theme')}</span><Select label={t('prefs.theme')} value={theme} onChange={setTheme} options={[system, ...['light', 'dark'].map(value => ({ value, label: t(`prefs.${value}`) }))]} /></div>
      <div className="field" role="group" aria-label={t('prefs.lists')}><span>{t('prefs.lists')}</span>
        <Checkbox checked={colorNames} onChange={setColorNames}>{t('prefs.colorNames')}</Checkbox>
        <Checkbox checked={hideZeros} onChange={setHideZeros}>{t('prefs.hideZeros')}</Checkbox></div>
      <label className="field"><span>{t('prefs.watched')}</span><small>{t('prefs.watchedHint')}</small><textarea rows={5} spellCheck={false} value={watched} onChange={event => setWatched(event.target.value)} /></label>
      <label className="field"><span>{t('prefs.routine')}</span><small>{t('prefs.routineHint')}</small><textarea rows={5} spellCheck={false} value={routine} onChange={event => setRoutine(event.target.value)} /></label>
      <label className="field"><span>{t('prefs.reports')}</span><small>{t('prefs.reportsHint')}</small><textarea rows={3} spellCheck={false} value={reports} onChange={event => setReports(event.target.value)} /></label>
    </div>
    <footer><Button onClick={onClose}>{t('cancel')}</Button><Button primary onClick={() => onSave(next)}>{t('prefs.save')}</Button></footer>
  </Dialog>;
}
