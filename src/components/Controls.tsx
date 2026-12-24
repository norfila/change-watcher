import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

export const Button = ({ primary, className = '', ...rest }: ButtonProps & { primary?: boolean }) =>
  <button type="button" className={`button ${primary ? 'is-primary' : ''} ${className}`} {...rest} />;

export const IconButton = ({ label, className = '', ...rest }: ButtonProps & { label: string }) =>
  <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} {...rest} />;

/** With an icon, the label is only the name and the tooltip. */
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; icon?: ReactNode }[]; onChange: (value: T) => void; label: string }) {
  return <div className="segmented" role="group" aria-label={label}>
    {options.map(option => <button key={option.value} type="button" aria-pressed={option.value === value} onClick={() => onChange(option.value)}
      {...(option.icon && { className: 'is-icon', 'aria-label': option.label, title: option.label })}>{option.icon ?? option.label}</button>)}
  </div>;
}

export const Checkbox = ({ checked, onChange, children }: { checked: boolean; onChange: (checked: boolean) => void; children: ReactNode }) =>
  <label className="checkbox">
    <input type="checkbox" className="sr-only" checked={checked} onChange={event => onChange(event.target.checked)} />
    <span className="checkbox-box" aria-hidden="true">{checked && <Check size={12} strokeWidth={3} />}</span>
    {children}
  </label>;

export const Message = ({ children, tone = '' }: { children: ReactNode; tone?: '' | 'error' | 'note' }) =>
  <p className={`message ${tone}`} role={tone === 'error' ? 'alert' : undefined}>{children}</p>;

/** Only shows up if it takes a moment, so that short waits don't flicker. */
export function Loading() {
  const { t } = useTranslation();
  return <p className="message is-loading">{t('loading')}</p>;
}
