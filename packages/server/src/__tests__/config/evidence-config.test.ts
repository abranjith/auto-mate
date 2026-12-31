import { describe, expect, it } from 'vitest';
import { getEvidenceConfig } from '../../config/env';

describe('getEvidenceConfig', () => {
  it('uses the defaults and reads both overrides', () => {
    expect(getEvidenceConfig({})).toEqual({ maxEvidenceRows: 1_000_000, evidenceTimeoutMs: 30_000 });
    expect(getEvidenceConfig({ AUTOMATE_MAX_EVIDENCE_ROWS: '5', AUTOMATE_EVIDENCE_TIMEOUT_MS: '100' })).toEqual({ maxEvidenceRows: 5, evidenceTimeoutMs: 100 });
  });
  it.each([['AUTOMATE_MAX_EVIDENCE_ROWS', '0'], ['AUTOMATE_MAX_EVIDENCE_ROWS', 'many'], ['AUTOMATE_EVIDENCE_TIMEOUT_MS', '-1'], ['AUTOMATE_EVIDENCE_TIMEOUT_MS', '1.5']])('rejects %s=%s by name', (name, value) => {
    expect(() => getEvidenceConfig({ [name]: value })).toThrow(name);
  });
});
