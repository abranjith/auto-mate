import { describe, expect, it } from 'vitest';
import { ACCESS_ACTIONS, MAX_ACCESS_REASON_CHARS, NO_ACCESS_SENTENCE, askForAnotherWay, describeAccess, matchAccessReasons, nameAccess, parseAccess, parseAccessReasons, showAccess, type AccessEntry } from '../../verification/access';

const site: AccessEntry = { kind: 'website', target: 'api.example.com', actions: ['gets'], places: [{ path: 'main.py', line: 3 }] };
const folder: AccessEntry = { kind: 'folder', target: 'D:\\Reports', actions: ['changes'], places: [] };
const program: AccessEntry = { kind: 'program', target: 'git', actions: ['starts'], places: [] };

describe('describeAccess', () => {
  it.each<[AccessEntry, string]>([
    [site, 'gets information. This site could receive data from your files.'],
    [{ ...site, actions: ['sends', 'gets'] }, 'gets information and sends information. This site could receive data from your files.'],
    [{ ...site, target: 'http://api.example.com' }, 'gets information. This site could receive data from your files. The connection is not encrypted.'],
    [folder, 'changes files. These are your real files, not copies.'],
    [{ ...folder, actions: ['deletes', 'reads', 'changes'] }, 'reads files, changes files, and deletes files. These are your real files, not copies.'],
    [program, "starts this program. Auto-Mate can't see what it does."],
  ])('words %j', (entry, text) => expect(describeAccess(entry)).toBe(text));
  it('has words for every action and repeats nothing from the code', () => {
    for (const action of ACCESS_ACTIONS) expect(describeAccess({ kind: 'folder', target: 'SENTINEL', actions: [action] })).not.toMatch(/undefined|SENTINEL/);
  });
  it('promises nothing about safety', () => {
    for (const text of [NO_ACCESS_SENTENCE, describeAccess(site), describeAccess(program)]) expect(text).not.toMatch(/\b(?:safe|secure|sandbox|isolated)\b/i);
  });
});

describe('nameAccess', () => {
  it.each<[AccessEntry['kind'], string, string]>([
    ['website', 'api.example.com', 'api.example.com'],
    ['website', 'http://api.example.com', 'api.example.com'],
    ['folder', '~', 'Your whole home folder'],
    ['folder', '~/Downloads', 'Downloads in your home folder'],
    ['folder', '%TEMP%/work', "Your computer's temporary folder/work"],
    ['folder', 'D:\\Reports', 'D:\\Reports'],
    ['program', 'git', 'git'],
  ])('names a %s %s', (kind, target, name) => expect(nameAccess({ kind, target })).toBe(name));
});

describe('askForAnotherWay', () => {
  it('names what to avoid', () => {
    expect(askForAnotherWay([])).toBe('');
    expect(askForAnotherWay([site])).toBe('Do this without using api.example.com.');
    expect(askForAnotherWay([site, { kind: 'folder', target: '~' }, program])).toBe('Do this without using api.example.com, your whole home folder, and git.');
  });
});

describe('parseAccess', () => {
  it('keeps "none found" apart from "not recorded"', () => {
    expect(parseAccess('[]')).toEqual([]);
    expect(parseAccess(null)).toBeNull();
    expect(parseAccess(undefined)).toBeNull();
    expect(parseAccess(JSON.stringify([site]))).toEqual([site]);
  });
  it.each(['{', '{}', '[{"kind":"website"}]', JSON.stringify([{ ...site, kind: 'camera' }])])('never reads damaged text %s as nothing', (stored) => expect(parseAccess(stored)).toBeNull());
});

describe('matchAccessReasons and showAccess', () => {
  const reason = (kind: AccessEntry['kind'], target: string, text = 'Needed.') => ({ kind, target, reason: text });
  it('finds entries without a reason and reasons for nothing', () => {
    const result = matchAccessReasons([site, folder], [reason('website', 'API.example.com'), reason('program', 'curl')]);
    expect(result.missing).toEqual([folder]);
    expect(result.unused).toEqual([reason('program', 'curl')]);
  });
  it('does not accept a blank reason or one for another kind', () => {
    expect(matchAccessReasons([site], [reason('website', 'api.example.com', '  ')]).missing).toEqual([site]);
    expect(matchAccessReasons([program], [reason('folder', 'git')]).missing).toEqual([program]);
  });
  it('orders by kind, then target, and puts each reason beside its entry', () => {
    const other = { ...site, target: 'a.example.com' };
    const shown = showAccess([program, folder, site, other], [reason('program', 'git', ' To read the history. ')]);
    expect(shown.map(({ target }) => target)).toEqual(['a.example.com', 'api.example.com', 'D:\\Reports', 'git']);
    expect(shown.map((entry) => entry.reason)).toEqual([null, null, null, 'To read the history.']);
  });
});

describe('parseAccessReasons', () => {
  const reason = { kind: 'website', target: 'api.example.com', reason: 'Gets the rates.' };
  it('reads stored reasons', () => expect(parseAccessReasons(JSON.stringify([reason]))).toEqual([reason]));
  it.each([null, undefined, '{', '{}', JSON.stringify([{ ...reason, kind: 'camera' }]), JSON.stringify([{ ...reason, reason: 'x'.repeat(MAX_ACCESS_REASON_CHARS + 1) }])])('gives no reasons for %s', (stored) => expect(parseAccessReasons(stored)).toEqual([]));
});
