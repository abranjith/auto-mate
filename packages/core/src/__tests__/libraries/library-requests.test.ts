import { describe, expect, it } from 'vitest';
import { describeLibraryStep, describeOtherLibraries, libraryQuestionKey, parseLibraryQuestionKey, summarizeLibraries } from '../../libraries/library-requests';

describe('library question keys', () => {
  it.each([{ librarySetId: 3, name: 'yfinance', moved: false }, { librarySetId: 12, name: 'scikit-learn', moved: true }])('reads back what it wrote: %o', (key) => {
    expect(parseLibraryQuestionKey(libraryQuestionKey(key))).toEqual(key);
  });
  it.each([null, '', '0:date:col', 'library:x:new:yfinance', 'library:3:new:Yfinance', 'library:3:other:yfinance', 'library:3:new:'])('takes %o for some other question', (key) => {
    expect(parseLibraryQuestionKey(key)).toBeNull();
  });
});

describe('describeOtherLibraries', () => {
  it.each([[0, 1, null], [1, 1, '1 other library comes with it.'], [12, 1, '12 other libraries come with it.'], [2, 3, '2 other libraries come with them.']] as const)('%i with %i requested', (others, requested, text) => {
    expect(describeOtherLibraries(others, requested)).toBe(text);
  });
});

describe('summarizeLibraries', () => {
  it('names what was asked for and counts the rest', () => {
    expect(summarizeLibraries([{ name: 'yfinance', version: '1.9.0', requested: true }, { name: 'peewee', version: '4.0.0', requested: false }])).toEqual({ requested: [{ name: 'yfinance', version: '1.9.0' }], others: 1 });
  });
});

describe('describeLibraryStep', () => {
  it.each([
    [{ step: 'adding', libraries: ['a', 'b'], reason: null }, 'Adding a, b…'],
    [{ step: 'added', libraries: ['a'], reason: null }, 'Added a.'],
    [{ step: 'refused', libraries: ['a'], reason: 'Too new.' }, 'Did not add a. Too new.'],
    [{ step: 'failed', libraries: [], reason: null }, 'Did not add a library.'],
  ] as const)('%o', (event, text) => { expect(describeLibraryStep(event)).toBe(text); });
});
