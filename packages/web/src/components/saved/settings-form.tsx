import { useId } from 'react';
import { describeSettingRange, formatSettingValue, type DeclaredSetting } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';
import { isChanged, shown, type SettingsDraft, type SettingsReading } from './settings-draft';

interface FieldProps { readonly setting: DeclaredSetting; readonly draft: SettingsDraft; readonly problem: string | undefined; onChange(value: string | boolean): void }

/** "Changed. Usually 6 months. Any whole number from 1 to 60." */
function hint(setting: DeclaredSetting, changed: boolean): string {
  const usual = `${changed ? 'Changed. ' : ''}Usually ${formatSettingValue(setting, setting.default)}.`;
  return setting.kind === 'number' ? `${usual} Any ${setting.integer ? 'whole number' : 'number'} from ${describeSettingRange(setting)}.` : usual;
}

function Control({ setting, draft, id, describedBy, invalid, onChange }: Omit<FieldProps, 'problem'> & { id: string; describedBy: string; invalid: boolean }) {
  const value = shown(setting, draft);
  const common = { id, 'aria-describedby': describedBy, 'aria-invalid': invalid };
  if (setting.kind === 'choice') return <select {...common} className={ds.fieldInput} value={String(value)} onChange={(event) => onChange(event.target.value)}>{setting.options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select>;
  return <div className={ds.amountRow}><input {...common} inputMode={setting.kind === 'number' && setting.integer && setting.min >= 0 ? 'numeric' : 'text'} autoComplete="off" className={ds.amountInput} value={String(value)} onChange={(event) => onChange(event.target.value)} />{setting.kind === 'number' && setting.unit ? <span><UntrustedText value={setting.unit} /></span> : null}</div>;
}

/** One setting with its label, what it allows, and what is wrong with it. */
function SettingField({ setting, draft, problem, onChange }: FieldProps) {
  const id = useId(), hintId = `${id}-hint`, problemId = `${id}-problem`;
  const describedBy = problem ? `${problemId} ${hintId}` : hintId;
  const label = <UntrustedText value={setting.label} />;
  return <div className={ds.fieldGroup}>
    {setting.kind === 'yes_no'
      ? <label className={ds.optionRow}><input type="checkbox" className={ds.optionInput} aria-describedby={describedBy} checked={shown(setting, draft) === true} onChange={(event) => onChange(event.target.checked)} /><span>{label}</span></label>
      : <><label htmlFor={id} className={ds.fieldLabel}>{label}</label><Control setting={setting} draft={draft} id={id} describedBy={describedBy} invalid={!!problem} onChange={onChange} /></>}
    {problem ? <p id={problemId} role="alert" className={ds.dangerText}>{problem}</p> : null}
    <p id={hintId} className={ds.smallMuted}>{setting.help ? <><UntrustedText value={setting.help} /> </> : null}<UntrustedText value={hint(setting, isChanged(setting, draft))} /></p>
  </div>;
}

/** The values a person can change for one run. They start at their usual values. */
export function SettingsForm({ settings, draft, problems, onChange }: { settings: readonly DeclaredSetting[]; draft: SettingsDraft; problems: SettingsReading['problems']; onChange: (draft: SettingsDraft) => void }) {
  return <section className={ds.section} aria-labelledby="run-settings-title"><h2 id="run-settings-title" className={ds.subheading}>Settings for this run</h2>
    {settings.map((setting) => <SettingField key={setting.name} setting={setting} draft={draft} problem={problems[setting.name]} onChange={(value) => onChange({ ...draft, [setting.name]: value })} />)}
    {settings.some((setting) => isChanged(setting, draft)) ? <div><button type="button" className={ds.linkButton} onClick={() => onChange({})}>Use the usual values</button></div> : null}
  </section>;
}
