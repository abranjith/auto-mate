import { ds } from '../../design-system/tokens';

/** One choice in a list of radio buttons. */
export interface Option { readonly id: string; readonly label: string; readonly description?: string }

/**
 * A group of radio buttons, in a scrolling box when the list can be long.
 *
 * @param props.name A name unique on the page.
 * @returns The labelled group. Labels are text, whatever they contain.
 * @example <OptionList name="model" legend="Which AI model?" options={models} value={id} onChange={setId} long />
 */
export function OptionList({ name, legend, options, value, onChange, disabled = false, long = false, hideLegend = false }: {
  readonly name: string; readonly legend: string; readonly options: readonly Option[]; readonly value: string | null;
  readonly onChange: (id: string) => void; readonly disabled?: boolean; readonly long?: boolean; readonly hideLegend?: boolean;
}) {
  return <fieldset className={ds.fieldGroup} disabled={disabled}>
    <legend className={hideLegend ? ds.srOnly : ds.fieldLabel}>{legend}</legend>
    <div className={long ? ds.pickList : undefined}>
      {options.map((option) => <label key={option.id} className={ds.optionRow}>
        <input type="radio" name={name} className={ds.optionInput} checked={value === option.id} onChange={() => onChange(option.id)} />
        <span>{option.label}{option.description ? <span className={`block ${ds.smallMuted}`}>{option.description}</span> : null}</span>
      </label>)}
    </div>
  </fieldset>;
}
