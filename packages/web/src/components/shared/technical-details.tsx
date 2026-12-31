import { ds } from '../../design-system/tokens';
import { useTechnicalDetails } from './use-technical-details';

/**
 * The switch for technical details, directly above what it reveals (UX-008).
 *
 * @param props.text The exact text to show when it is on.
 * @returns The switch and, when it is on, the text.
 * @example <TechnicalDetails text={check.technicalMessage} />
 */
export function TechnicalDetails({ text }: { readonly text: string }) {
  const [on, setOn] = useTechnicalDetails();
  return <div className={ds.fieldGroup}>
    <label className={ds.optionRow}><input type="checkbox" role="switch" className={ds.optionInput} checked={on} aria-checked={on} onChange={(event) => setOn(event.target.checked)} /><span className={ds.small}>Show technical details</span></label>
    {on ? <pre className={ds.exactText} tabIndex={0}>{text}</pre> : null}
  </div>;
}
