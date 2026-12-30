import { describe, expect, it } from 'vitest';
import { describeScriptError } from '../../history/script-error';

describe('describeScriptError', () => {
  it('uses the last exception in a chained traceback and explains a missing key', () => {
    expect(describeScriptError("KeyError: 'first'\n\nDuring handling…\n\nTraceback\n  File \"main.py\"\nKeyError: 'region'\n")).toEqual({ message: "KeyError: 'region'", explanation: "The script looked for 'region' in the data and could not find it." });
  });
  it('accepts dotted names and leaves other errors unexplained', () => {
    expect(describeScriptError('pandas.errors.ParserError: bad line\r\n')).toEqual({ message: 'pandas.errors.ParserError: bad line', explanation: null });
  });
  it('returns null when there is no error to name', () => {
    for (const text of [null, '', 'just a warning', '  ValueError: indented source']) expect(describeScriptError(text)).toBeNull();
  });
  it('bounds a long message', () => {
    expect(describeScriptError(`KeyError: ${'x'.repeat(5_000)}`)).toMatchObject({ explanation: null, message: expect.stringMatching(/^.{300}…$/) });
  });
});
