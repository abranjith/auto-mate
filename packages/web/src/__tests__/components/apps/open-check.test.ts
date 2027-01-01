// FEAT-125 TASK-004: when an app counts as opened.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OpenCheck } from '../../../components/apps/open-check';

const result = vi.fn();
beforeEach(() => { vi.useFakeTimers(); result.mockReset(); });
afterEach(() => { vi.useRealTimers(); });

it('passes one second after the load, not before', () => {
  const check = new OpenCheck(result);
  vi.advanceTimersByTime(9_000); check.loaded(); vi.advanceTimersByTime(999);
  expect(result).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(result.mock.calls).toEqual([[null]]);
});
it('fails on a problem 0.9 seconds after the load, once', () => {
  const check = new OpenCheck(result);
  check.loaded(); vi.advanceTimersByTime(900);
  expect(check.problem({ kind: 'error', line: 2 })).toBe(true);
  vi.advanceTimersByTime(20_000);
  expect(result.mock.calls).toEqual([[{ kind: 'error', line: 2 }]]);
});
it('takes no problem after it passed', () => {
  const check = new OpenCheck(result);
  check.loaded(); vi.advanceTimersByTime(1_000);
  expect(check.problem({ kind: 'error' })).toBe(false);
  check.loaded(); vi.advanceTimersByTime(20_000);
  expect(result.mock.calls).toEqual([[null]]);
});
it('fails after 10 seconds without a load', () => {
  new OpenCheck(result);
  vi.advanceTimersByTime(9_999);
  expect(result).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1);
  expect(result.mock.calls).toEqual([[{ kind: 'timeout' }]]);
});
it('says nothing once given up', () => {
  new OpenCheck(result).cancel(); vi.advanceTimersByTime(20_000);
  expect(result).not.toHaveBeenCalled();
});
