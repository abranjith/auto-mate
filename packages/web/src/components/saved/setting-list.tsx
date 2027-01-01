import { describeSettingRange, formatSettingValue, type DeclaredSetting } from '@automate/core';
import { ds } from '../../design-system/tokens';
import { UntrustedText } from '../shared/untrusted-text';

/** The settings a saved task has: "Older than — usually 6 months (1 to 60)". */
export function SettingList({ settings }: { settings: readonly DeclaredSetting[] }) {
  return <ul className={ds.lineList}>{settings.map((setting) => <li key={setting.name}><UntrustedText value={setting.label} /> — usually <UntrustedText value={formatSettingValue(setting, setting.default)} /> <span className={ds.textMuted}>({describeSettingRange(setting)})</span>{setting.help ? <span className={ds.source}><UntrustedText value={setting.help} /></span> : null}</li>)}</ul>;
}
