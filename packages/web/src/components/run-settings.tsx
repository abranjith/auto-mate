import { SETTINGS_CHANGED_NOTE, type RunSetting } from '@automate/core';
import { ds } from '../design-system/tokens';
import { UntrustedText } from './shared/untrusted-text';

/** The settings of one run. A changed one also shows its usual value, and `checked` adds what the checks did not cover. */
export function RunSettings({ settings, checked = false }: { settings: readonly RunSetting[]; checked?: boolean }) {
  return <div className={ds.stackTight}>
    <ul className={ds.lineList}>{settings.map((setting, index) => <li key={index}><UntrustedText value={setting.label} />: <strong><UntrustedText value={setting.value} /></strong>{setting.changed ? <span className={ds.source}>Changed. Usually <UntrustedText value={setting.usual} />.</span> : null}</li>)}</ul>
    {checked && settings.some(({ changed }) => changed) ? <p className={ds.noteWarning}>{SETTINGS_CHANGED_NOTE}</p> : null}
  </div>;
}
