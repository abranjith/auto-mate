import { Value } from '@sinclair/typebox/value';
import { describe, expect, it } from 'vitest';
import { APP_BLOCKED_DIRECTIVES, APP_ERROR_NAMES, AppMessageSchema, AppProblemSchema, boundAppProblem } from '../../index';

describe('AppMessageSchema', () => {
  it.each([
    [{ type: 'loaded' }], [{ type: 'flushed' }], [{ type: 'load', id: 1 }], [{ type: 'save', id: 2, value: { any: ['thing', null] } }], [{ type: 'save', id: 2, value: null }],
    [{ type: 'problem', kind: 'error', errorName: 'TypeError', line: 4 }], [{ type: 'problem', kind: 'blocked', directive: 'connect-src' }], [{ type: 'problem', kind: 'rejection' }],
  ])('accepts %j', (message) => expect(Value.Check(AppMessageSchema, message)).toBe(true));

  it.each([
    [null], ['loaded'], [[]], [{}], [{ type: 'other' }], [{ type: 'load' }], [{ type: 'load', id: 0 }], [{ type: 'load', id: 1.5 }], [{ type: 'load', id: '1' }],
    [{ type: 'load', id: 1, appId: 2 }], [{ type: 'save', id: 1, value: 1, appId: 2 }],
    // The page decides these two itself, so an app cannot report them.
    [{ type: 'problem', kind: 'timeout' }], [{ type: 'problem', kind: 'left' }],
    [{ type: 'problem', kind: 'error', message: 'what the person typed' }], [{ type: 'problem', kind: 'error', errorName: 'x'.repeat(101) }], [{ type: 'problem', kind: 'error', line: 0 }],
  ])('refuses %j', (message) => expect(Value.Check(AppMessageSchema, message)).toBe(false));
});

describe('boundAppProblem', () => {
  it('keeps known names and the line', () => {
    expect(boundAppProblem({ kind: 'error', errorName: 'TypeError', line: 7 })).toEqual({ kind: 'error', errorName: 'TypeError', line: 7 });
    expect(boundAppProblem({ kind: 'blocked', directive: 'img-src' })).toEqual({ kind: 'blocked', directive: 'img-src' });
  });
  it('drops a name that is not on the lists', () => expect(boundAppProblem({ kind: 'error', errorName: 'Ann owes 40', directive: 'secret' })).toEqual({ kind: 'error' }));
  it('only ever lists names that fit the schema', () => {
    for (const errorName of APP_ERROR_NAMES) expect(Value.Check(AppProblemSchema, { kind: 'error', errorName })).toBe(true);
    for (const directive of APP_BLOCKED_DIRECTIVES) expect(Value.Check(AppProblemSchema, { kind: 'blocked', directive })).toBe(true);
  });
});
