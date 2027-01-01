import { describe, expect, it } from 'vitest';
import { CLARIFICATION_STYLE_RULES, NO_FILE_SYSTEM_PROMPT } from '../../index';

describe('NO_FILE_SYSTEM_PROMPT', () => {
  it.each([
    ['the file types Auto-Mate works on', /CSV and Excel files that the person attaches/],
    ['what it can make from them', /tables, charts, and reports/],
    ['the two things it can do without a file', /answer in words, or make one small app with submit_app/],
    ['that it makes no files or reports here', /cannot make files or reports/],
    ['not to paste code', /Never paste programs, scripts, or app code into the conversation/],
    ['to name the file a new task needs', /which CSV or Excel file to attach to a new task/],
    ['to stay brief and plain', /briefly, in plain English/],
  ])('says %s', (_, words) => expect(NO_FILE_SYSTEM_PROMPT).toMatch(words));

  it('carries the shared question rules exactly once', () => {
    expect(NO_FILE_SYSTEM_PROMPT.split(CLARIFICATION_STYLE_RULES)).toHaveLength(2);
  });
});
