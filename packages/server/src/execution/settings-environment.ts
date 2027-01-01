import { effectiveSettings, resolveSettingValues, parseDeclaredSettings, settingsEnvironment } from '@automate/core';
import type { CodeVersionRow } from '../db/repositories/code-version-repository';
import type { ExecutionRow } from '../db/repositories/execution-repository';

type Declaring = Pick<CodeVersionRow, 'declaredSettings'>;

/** The settings the checks run with: always the usual values, so a check stays a fact about the code and its runtime. */
export function usualSettingsEnvironment(version: Declaring): Record<string, string> {
  return settingsEnvironment(resolveSettingValues(parseDeclaredSettings(version.declaredSettings)));
}

/** The settings the approved run uses. Code without settings gets no entry at all. */
export function runSettingsEnvironment(version: Declaring, execution: Pick<ExecutionRow, 'settingValues'>): Record<string, string> {
  return settingsEnvironment(effectiveSettings(version.declaredSettings, execution.settingValues).values);
}
