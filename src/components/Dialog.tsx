import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { refocus } from '../lib/shortcuts.ts';
import { Button } from './Controls.tsx';
import './dialog.css';

/** `changed`: something was typed or chosen that is not saved yet, so Escape, a click beside the dialog and `data-close` ask first. */
export function Dialog({ title, onClose, changed = false, children, className = '' }: { title: string; onClose: () => void; changed?: boolean; children: ReactNode; className?: string }) {
  const { t } = useTranslation();
  const [asking, setAsking] = useState(false);
  const field = useRef<HTMLElement | null>(null);
  const element = useRef<HTMLElement>(null);
  const ask = () => { field.current = document.activeElement as HTMLElement | null; setAsking(true); };
  const goOn = () => { setAsking(false); field.current?.focus(); };
  const close = useRef(onClose); close.current = !changed ? onClose : asking ? goOn : ask;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => (element.current?.querySelector<HTMLElement>('[data-autofocus]') ?? element.current?.querySelector<HTMLElement>('input,button') ?? element.current)?.focus());
    return () => { cancelAnimationFrame(frame); if (previous?.isConnected) previous.focus({ preventScroll: true }); refocus(); };
  }, []);
  // Without `preventDefault` the click beside the dialog would take the focus away from the question it opens.
  return createPortal(<div className="modal-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) { event.preventDefault(); close.current(); } }}>
    <section ref={element} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className={`modal ${className}`} onClick={event => { if (event.target instanceof Element && event.target.closest('[data-close]')) close.current(); }} onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close.current(); }
      if (event.key === 'Tab') {
        const controls = [...(element.current?.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex="0"]') ?? [])].filter(item => item.getClientRects().length);
        const first = controls[0], last = controls.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}>{children}
      {asking && changed && <div className="modal-ask" role="alert"><p>{t('discard.text')}</p><Button autoFocus onClick={goOn}>{t('discard.keep')}</Button><Button primary onClick={onClose}>{t('discard.drop')}</Button></div>}
    </section>
  </div>, document.body);
}
