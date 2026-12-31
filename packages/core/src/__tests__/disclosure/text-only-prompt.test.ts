import { describe, expect, it } from 'vitest';
import { CLARIFICATION_STYLE_RULES, TEXT_ONLY_SYSTEM_PROMPT } from '../../index';

describe('TEXT_ONLY_SYSTEM_PROMPT', () => {
  it.each([
    ['the file types Auto-Mate works on', /CSV and Excel files that the person attaches/],
    ['what it can make from them', /tables, charts, and reports/],
    ['that nothing is created or run here', /only answer in words: nothing will be created or run/],
    ['not to hand over code to save', /Do not paste programs, scripts, or whole apps/],
    ['to name the file a new task needs', /which CSV or Excel file to attach to a new task/],
    ['to stay brief and plain', /briefly, in plain English/],
  ])('says %s', (_, words) => expect(TEXT_ONLY_SYSTEM_PROMPT).toMatch(words));

  it('carries the shared question rules exactly once', () => {
    expect(TEXT_ONLY_SYSTEM_PROMPT.split(CLARIFICATION_STYLE_RULES)).toHaveLength(2);
  });
});
