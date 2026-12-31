import i18n from '../i18n/index.ts';
import { dayOf } from './history.ts';

/** The chosen language with the system's region, so that English does not mean US dates everywhere. */
const locale = () => new Intl.Locale(i18n.language, { region: new Intl.Locale(navigator.language).maximize().region });

const format = (seconds: number, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale(), options).format(seconds * 1000);

export const dateTime = (seconds: number) => format(seconds, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const fullDate = (seconds: number) => format(seconds, { day: 'numeric', month: 'short', year: 'numeric' });
export const time = (seconds: number) => format(seconds, { hour: '2-digit', minute: '2-digit' });
export const day = (seconds: number) => format(seconds, { weekday: 'long', day: 'numeric', month: 'long' });
/** With "today" or "yesterday" in front, where that is so. */
export function dayTitle(seconds: number) {
  const ago = dayOf(new Date(seconds * 1000)) - dayOf(new Date());
  if (ago < -1 || ago > 0) return day(seconds);
  const word = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' }).format(ago, 'day');
  return `${word[0].toLocaleUpperCase()}${word.slice(1)}, ${day(seconds)}`;
}
export const shortDay = (date: Date) => format(date.getTime() / 1000, { day: 'numeric', month: 'numeric' });
/** By the language alone: in an English sentence 3.903 would be read as less than four. */
export const number = (value: number) => new Intl.NumberFormat(i18n.language).format(value);

/** By folder, then by name; 2 comes before 10. */
export const byPath = (a: { path: string }, b: { path: string }) => { const [x, y] = [splitPath(a.path), splitPath(b.path)]; return x.folder.localeCompare(y.folder) || x.name.localeCompare(y.name, undefined, { numeric: true }); };

export function splitPath(path: string) {
  const at = path.lastIndexOf('/') + 1;
  return { folder: path.slice(0, at), name: path.slice(at) };
}
