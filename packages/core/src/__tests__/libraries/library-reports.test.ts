// FEAT-123 TASK-009: what is said about problems reported after a library was added.
import { describe, expect, it } from 'vitest';
import { LibraryReportedError, describeReportedLibrary, libraryNotice, type LibraryProblem, type LibraryRecord } from '../../index';

const AT = '2027-01-01T12:00:00.000Z';
const problem = (id: string, over: Partial<LibraryProblem> = {}): LibraryProblem => ({ id, severity: 'high', malicious: false, fixed: true, ...over });
const record = (name: string, problems: LibraryProblem[] = []): LibraryRecord => ({ name, version: '1.9.0', requested: true, releasedAt: null, origin: null, firstReleasedAt: null, problems });

describe('libraryNotice', () => {
  it('says nothing when nothing is reported, or only what was known when it was added', () => {
    expect(libraryNotice([record('a')], [], AT)).toBeNull();
    expect(libraryNotice([record('a', [problem('GHSA-1')])], [{ name: 'a', problems: [problem('GHSA-1')] }], AT)).toBeNull();
  });

  it('counts only the new problems, as a note that holds nothing', () => {
    expect(libraryNotice([record('a', [problem('GHSA-1')])], [{ name: 'a', problems: [problem('GHSA-1'), problem('GHSA-2', { severity: 'low', fixed: false })] }], AT))
      .toEqual({ reported: null, notes: ['a 1.9.0, a library this task uses, now has 1 known security problem, rated low. No fix is out yet.'], checkedAt: AT });
  });

  it('names a malicious library, which is not repeated as a note, beside other notes', () => {
    const notice = libraryNotice([record('a'), record('b')], [{ name: 'a', problems: [problem('GHSA-2')] }, { name: 'b', problems: [problem('MAL-1', { malicious: true })] }], AT);
    expect(notice).toMatchObject({ reported: 'b', notes: [expect.stringMatching(/^a 1\.9\.0/)] });
    expect(new LibraryReportedError('b').message).toBe(`${describeReportedLibrary('b')} Repair the task with AI to use another library.`);
  });

  it('ignores a report about a library the set does not hold', () => {
    expect(libraryNotice([record('a')], [{ name: 'z', problems: [problem('GHSA-2')] }], AT)).toBeNull();
  });
});
