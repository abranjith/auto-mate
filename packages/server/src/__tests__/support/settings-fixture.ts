// Shared FEAT-121 test support: settings a script declares, and a script that reads them. Not a test file.
import type { DeclaredSetting } from '@automate/core';
import { MAIN_PY } from './generation-harness';

export const MONTHS = { name: 'months', label: 'Older than', kind: 'number', default: 6, min: 1, max: 60, integer: true, unit: 'months' } as const satisfies DeclaredSetting;
export const TOTAL_ROW = { name: 'total_row', label: 'Add a total row', kind: 'yes_no', default: false } as const satisfies DeclaredSetting;

/** The harness's script, also reading these settings the way the code contract asks. */
export function scriptReading(settings: readonly DeclaredSetting[]): string {
  const reads = settings.map(({ name, default: usual }) => `    ${name} = settings.get("${name}", ${typeof usual === 'boolean' ? (usual ? 'True' : 'False') : JSON.stringify(usual)})\n`).join('');
  return MAIN_PY.replace('import os\n', 'import json\nimport os\n').replace('def main():\n', `def main():\n    settings = json.loads(os.environ.get("AUTOMATE_SETTINGS", "{}"))\n${reads}`);
}

/** Harness options for a first run whose code has these settings. */
export const withSettings = (settings: readonly DeclaredSetting[]) => ({ script: scriptReading(settings), finalize: { declaredSettings: settings } });
