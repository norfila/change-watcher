import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pin as PinIcon, PinOff, X } from 'lucide-react';
import { Button, IconButton, Message } from '../components/Controls.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { Select } from '../components/Select.tsx';
import { backend, errorCode } from '../lib/backend.ts';
import { dateTime } from '../lib/format.ts';
import { plain } from '../lib/news.ts';
import type { Pin, Preferences, Project } from '../lib/types.ts';
import { needsLook, samePin, watchedFiles } from '../lib/usePins.ts';
import type { PinCheck } from '../lib/usePins.ts';
import type { Selection } from './selection.ts';
import './pins.css';

/** The sentence as it is read, without the signs of Markdown and on one line. */
const readable = (text: string) => text.split('\n').map(plain).join(' ');

export const MAX_LENGTH = 500;
const SEARCH_AFTER = 250;

/** What was marked in the comparison, or nothing. */
export interface Draft { text: string; path: string | null }
export interface PinActions {
  onUnpin: (project: Project, pin: Pin) => void;
  /** From now on the sentence is looked for in another file. */
  onMove: (project: Project, pin: Pin, path: string) => void;
}

/** From the last version that has the sentence to the file as it is now. */
function selectLost({ pin, trace, where, fileGone }: PinCheck): Selection | null {
  if (!trace) return null;
  const path = fileGone && where ? where : pin.path;
  return { path, oldPath: trace.last.path === path ? null : trace.last.path, origin: { kind: 'pin', base: trace.last.commit, text: readable(pin.text) } };
}

function useStory() {
  const { t } = useTranslation();
  return ({ pin, state, where, fileGone, trace }: PinCheck) => {
    if (state === 'here') return t('pins.here', { path: pin.path });
    if (state === 'unknown') return t('pins.unknown', { path: pin.path });
    const what = state === 'elsewhere' ? t('pins.elsewhere', { path: pin.path, where }) : t(fileGone ? 'pins.fileGone' : 'pins.gone', { path: pin.path });
    const by = !trace ? t('pins.neverCommitted') : trace.lost ? t('pins.lostBy', { date: dateTime(trace.lost.time), subject: trace.lost.subject }) : t('pins.notCommitted');
    return `${what} ${by}`;
  };
}

/** Sentences that are no longer where they were pinned. They stay until the user decides. */
export function PinAlerts({ project, checks, named = false, onOpen, onUnpin, onMove }: PinActions & { project: Project; checks: PinCheck[] | undefined; named?: boolean; onOpen: (selection: Selection) => void }) {
  const { t } = useTranslation();
  const story = useStory();
  return checks?.filter(needsLook).map(check => {
    const { pin, state, where } = check;
    const selection = selectLost(check);
    return <article key={`${pin.path} ${pin.text}`} className={`pin-alert ${state === 'gone' ? 'is-gone' : ''}`} role="alert" title={story(check)}>
      <PinOff size={16} aria-hidden="true" />
      <div>
        <strong>{named && `${project.name}: `}{t(state === 'gone' ? 'pins.titleGone' : 'pins.titleElsewhere')}</strong>
        <blockquote>{readable(pin.text)}</blockquote>
        <p>{story(check)}</p>
      </div>
      <div className="pin-actions">
        {selection && <Button onClick={() => onOpen(selection)}>{t('pins.show')}</Button>}
        {where !== null && <Button onClick={() => onMove(project, pin, where)}>{t('pins.move')}</Button>}
        <Button onClick={() => onUnpin(project, pin)}>{t('pins.unpin')}</Button>
      </div>
    </article>;
  });
}

interface DialogProps extends Pick<PinActions, 'onUnpin'> { project: Project; preferences: Preferences; checks: PinCheck[] | undefined; draft: Draft; onPin: (pin: Pin) => void; onClose: () => void }

export function PinsDialog({ project, preferences, checks, draft, onPin, onUnpin, onClose }: DialogProps) {
  const { t } = useTranslation();
  const story = useStory();
  const [text, setText] = useState(draft.text);
  const [found, setFound] = useState<{ text: string; paths: string[]; error: string | null } | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const clean = text.trim();
  useEffect(() => {
    if (!clean || clean.length > MAX_LENGTH) { setFound(null); return; }
    let current = true;
    const timer = setTimeout(() => {
      // The file on the screen comes first; it may not be a watched one.
      const search = async () => {
        const paths = [...new Set([...draft.path ? [draft.path] : [], ...await watchedFiles(project, preferences)])];
        const states = await backend.findSentence(project.id, clean, paths);
        return paths.filter((_, index) => states[index] === 'here');
      };
      search().then(paths => ({ text: clean, paths, error: null }), error => ({ text: clean, paths: [], error: errorCode(error) })).then(result => { if (current) setFound(result); });
    }, SEARCH_AFTER);
    return () => { current = false; clearTimeout(timer); };
  }, [clean, project, preferences, draft.path]);

  const result = found?.text === clean ? found : null;
  const path = result && (chosen && result.paths.includes(chosen) ? chosen : result.paths[0]);
  const known = !!path && project.pins.some(pin => samePin(pin, { path, text: clean, at: 0 }));
  const answer = clean.length > MAX_LENGTH ? t('pins.tooLong', { count: MAX_LENGTH }) : !clean ? t('pins.hint') : !result ? t('pins.searching') : result.error ? t(`error.${result.error}`)
    : !path ? t('pins.notFound') : known ? t('pins.known') : result.paths.length > 1 ? t('pins.foundIn') : t('pins.foundInOne', { path });
  return <Dialog title={t('pins.title')} onClose={onClose} changed={!!clean && clean !== draft.text.trim()}>
    <header><h2>{t('pins.title')}</h2><IconButton label={t('close')} data-close><X size={16} /></IconButton></header>
    <p className="pins-intro">{t('pins.intro')}</p>
    <label className="field"><span>{t('pins.sentence')}</span>
      <textarea data-autofocus rows={3} value={text} onChange={event => setText(event.target.value)} /></label>
    <div className="pins-found"><span aria-live="polite">{answer}</span>
      {result && path && !known && result.paths.length > 1 && <Select label={t('pins.foundIn')} value={path} onChange={setChosen} options={result.paths.map(value => ({ value, label: value }))} listWidth={420} />}</div>
    <div className="pins-add"><Button primary disabled={!path || known} onClick={event => { if (path) { onPin({ path, text: clean, at: Math.floor(Date.now() / 1000) }); setText(''); setChosen(null); event.currentTarget.closest('.modal')?.querySelector('textarea')?.focus(); } }}><PinIcon size={15} aria-hidden="true" />{t('pins.pin')}</Button></div>
    {project.pins.length > 0 && <><h3>{t('pins.list', { name: project.name })}</h3>
      <ul className="pins">{project.pins.map(pin => {
        const check = checks?.find(check => samePin(check.pin, pin));
        return <li key={`${pin.path} ${pin.text}`} className={check && needsLook(check) ? 'is-gone' : ''}><div><blockquote>{readable(pin.text)}</blockquote><p>{check ? story(check) : t('loading')}</p></div>
          <IconButton label={t('pins.unpin')} onClick={() => onUnpin(project, pin)}><PinOff size={15} /></IconButton></li>;
      })}</ul></>}
    <Message tone="note">{t('pins.stored')}</Message>
  </Dialog>;
}

const inWord = (character: string | undefined) => character !== undefined && /[\p{L}\p{N}]/u.test(character);
/** From within a word to its beginning (-1) or end (1): half a word would not be found in the file. */
function wordEdge(node: Node, offset: number, by: 1 | -1): number {
  if (!(node instanceof Text) || !inWord(node.data[offset - 1]) || !inWord(node.data[offset])) return offset;
  while (inWord(node.data[by > 0 ? offset : offset - 1])) offset += by;
  return offset;
}

/** The text marked in the comparison, as the version it was marked in has it. */
export function markedText(body: HTMLElement | null): string {
  const selection = window.getSelection();
  if (!body || !selection?.rangeCount || selection.isCollapsed || !body.contains(selection.anchorNode) || !body.contains(selection.focusNode)) return '';
  const start = selection.anchorNode instanceof Element ? selection.anchorNode : selection.anchorNode?.parentElement;
  const old = !!start?.closest('.is-left, .line.is-removed');
  const range = selection.getRangeAt(0).cloneRange();
  range.setStart(range.startContainer, wordEdge(range.startContainer, range.startOffset, -1));
  range.setEnd(range.endContainer, wordEdge(range.endContainer, range.endOffset, 1));
  const part = range.cloneContents();
  for (const element of part.querySelectorAll(`.line-number, .sign, .gap, .button, .message, .is-titles, .commit-label, ${old ? '.half.is-right, ins' : '.half.is-left, .line.is-removed, del'}`)) element.remove();
  const lines = [...part.querySelectorAll('.text')].map(line => line.textContent ?? '');
  return (lines.length ? lines.join('\n') : part.textContent ?? '').trim();
}
