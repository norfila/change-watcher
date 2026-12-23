import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

// A new language is one more file in `locales`; nothing else has to change.
const files = import.meta.glob<Record<string, unknown>>('./locales/*.json', { eager: true, import: 'default' });
const resources = Object.fromEntries(Object.entries(files).map(([path, translation]) => [path.match(/(\w+)\.json$/)![1], { translation }]));
export const languages = Object.keys(resources).sort();

export function resolveLanguage(choice: string): string {
  if (languages.includes(choice)) return choice;
  return navigator.languages.map(language => language.split('-')[0]).find(language => languages.includes(language)) ?? 'en';
}

void i18n.use(initReactI18next).init({
  resources, lng: resolveLanguage('system'), fallbackLng: 'en', interpolation: { escapeValue: false }, returnNull: false,
});

export default i18n;
