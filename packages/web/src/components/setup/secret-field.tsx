import { useId, useState, type ReactNode } from 'react';
import { ds } from '../../design-system/tokens';

/** What a person must know before typing a key (UX-020). Plain, because Auto-Mate cannot stop a script from reading it. */
export const SAVED_KEY_NOTE = 'Saved on this computer and never shown again. A program Auto-Mate runs could read it.';

/**
 * A field for a key: hidden until the person asks to see it, and never offered to the browser to remember.
 *
 * @param props.value Held by the form that owns it, which clears it once it is sent.
 * @param props.describedBy The id of an error that belongs to the field.
 * @returns The labelled field with a show and hide button.
 * @example <SecretField label="Key" value={key} onChange={setKey} />
 */
export function SecretField({ label, value, onChange, disabled = false, placeholder, describedBy, note = SAVED_KEY_NOTE }: {
  readonly label: string; readonly value: string; readonly onChange: (value: string) => void; readonly disabled?: boolean;
  readonly placeholder?: string; readonly describedBy?: string; readonly note?: ReactNode;
}) {
  const id = useId();
  const [shown, setShown] = useState(false);
  return <div className={ds.fieldGroup}>
    <label className={ds.fieldLabel} htmlFor={id}>{label}</label>
    <div className={ds.fieldRow}>
      <input id={id} className={ds.fieldInput} type={shown ? 'text' : 'password'} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false}
        value={value} disabled={disabled} placeholder={placeholder} aria-describedby={[`${id}-note`, describedBy].filter(Boolean).join(' ')} onChange={(event) => onChange(event.target.value)} />
      <button type="button" className={ds.btnPlain} aria-pressed={shown} aria-controls={id} aria-label={shown ? 'Hide what you typed' : 'Show what you typed'} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>
    </div>
    <p id={`${id}-note`} className={ds.smallMuted}>{note}</p>
  </div>;
}
