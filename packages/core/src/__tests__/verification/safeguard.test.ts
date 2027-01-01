import { describe, expect, it } from 'vitest';
import { SafeguardBlockedError } from '../../errors/verification-errors';
import { ERROR_CODES } from '../../errors/error-codes';
import { PILOT_RULES, SAFEGUARD_RULES, UNRESTRICTED_RUN_NOTICE, UNRESTRICTED_RUN_REMINDER, describeSafeguardFinding, describeSafeguardRule, earlierRulesNote, findAnotherWay, safeguardInstruction, safeguardRulesOf } from '../../verification/safeguard';

describe('safeguard wording', () => {
  it.each([['the notice', UNRESTRICTED_RUN_NOTICE], ['the reminder', UNRESTRICTED_RUN_REMINDER]])('%s says the code cannot be contained and promises nothing more', (_name, text) => {
    expect(text).toMatch(/can't contain/);
    expect(text).not.toMatch(/\b(?:fully|safe|safely|secure|sandbox|isolated)\b/i);
  });
  it('has four pilot rules and no more', () => {
    expect(PILOT_RULES).toHaveLength(4);
    expect(Object.isFrozen(PILOT_RULES)).toBe(true);
  });
  it.each(SAFEGUARD_RULES)('words %s for a person and for the agent without its rule name', (rule) => {
    for (const text of [describeSafeguardRule(rule), safeguardInstruction(rule), describeSafeguardFinding({ rule, name: null })]) {
      expect(text.length).toBeGreaterThan(10);
      expect(text).not.toContain(rule);
    }
  });
  it('gives every rule its own words', () => {
    expect(new Set(SAFEGUARD_RULES.map(describeSafeguardRule)).size).toBe(SAFEGUARD_RULES.length);
    expect(new Set(SAFEGUARD_RULES.map(safeguardInstruction)).size).toBe(SAFEGUARD_RULES.length);
  });
});

describe('describeSafeguardFinding', () => {
  it('names the matched entry when there is one', () => {
    expect(describeSafeguardFinding({ rule: 'native_code', name: 'ctypes' })).toBe('This would load code that is not Python (ctypes), which Auto-Mate blocks.');
    expect(describeSafeguardFinding({ rule: 'native_code', name: null })).toBe('This would load code that is not Python, which Auto-Mate blocks.');
  });
  it('says an unreadable file was not checked', () => {
    expect(describeSafeguardFinding({ rule: 'unreadable_code', name: null })).toBe('Python cannot read this file, so it could not be checked and will not be run.');
  });
});

describe('safeguardRulesOf', () => {
  it('lists each broken rule once, in policy order', () => {
    expect(safeguardRulesOf([{ rule: 'outside_path' }, { rule: 'network_access' }, { rule: 'outside_path' }])).toEqual(['network_access', 'outside_path']);
    expect(safeguardRulesOf([])).toEqual([]);
  });
});

describe('SafeguardBlockedError', () => {
  it('carries the findings and keeps them out of its message', () => {
    const findings = [{ path: 'main.py', line: 3, column: 1, rule: 'native_code' as const, name: 'ctypes' }];
    const error = new SafeguardBlockedError(findings, 4);
    expect(error).toMatchObject({ code: ERROR_CODES.SAFEGUARD_BLOCKED, findings, overflow: 4 });
    expect(error.message).not.toMatch(/main\.py|ctypes|native_code/);
    expect(new SafeguardBlockedError([]).overflow).toBe(0);
  });
});

describe('findAnotherWay', () => {
  it('words the broken rules for the person to edit, and nothing when there are none', () => {
    expect(findAnotherWay([])).toBe('');
    expect(findAnotherWay(['native_code'])).toBe('Find another way to do this. The last code tried to load code that is not Python.');
    expect(findAnotherWay(['native_code', 'hidden_route'])).toMatch(/^Find another way to do this\. The last code tried to load code that is not Python and .+\.$/);
  });
});

describe('earlierRulesNote', () => {
  it('is left out when no rule was broken', () => expect(earlierRulesNote([])).toBeNull());
  it('gives each rule and what to do instead, in words the application wrote', () => {
    const note = earlierRulesNote(SAFEGUARD_RULES) ?? '';
    expect(note.split('\n')).toHaveLength(SAFEGUARD_RULES.length + 1);
    for (const rule of SAFEGUARD_RULES) expect(note).toContain(`- It tried to ${describeSafeguardRule(rule)}. ${safeguardInstruction(rule)}`);
  });
});
