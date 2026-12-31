import { expect, it } from 'vitest';
import { Value } from '@sinclair/typebox/value';
import { HOME_SECTION_LIMIT, HomeSummarySchema, type HomeSummary } from '../../index';

const at = '2026-12-01T10:00:00.000Z';
const result = { taskId: 1, taskName: 'n', executionId: 2, completedAt: at, firstInputName: null, inputCount: 0 };
const summary = (patch: object = {}): HomeSummary => ({ needsYou: { items: [], hasMore: false }, runningCount: 0, recentResults: { items: [result], hasMore: false }, savedTasks: { items: [{ id: 1, name: 'n', lastRunAt: null }], hasMore: false }, numbers: { tasksCompleted: 1, savedTaskReruns: 0, filesProduced: 0, handTime: null }, ...patch });
const results = (count: number) => ({ recentResults: { items: Array.from({ length: count }, () => result), hasMore: true } });

it.each([
  ['a small one', {}], ['a full section', results(HOME_SECTION_LIMIT)],
  ['time by hand', { numbers: { tasksCompleted: 1, savedTaskReruns: 1, filesProduced: 0, handTime: { minutes: 90, reruns: 1 } } }],
])('accepts %s', (_name, patch) => expect(Value.Check(HomeSummarySchema, summary(patch))).toBe(true));

it.each([
  ['more rows than a section holds', results(HOME_SECTION_LIMIT + 1)], ['a negative count', { runningCount: -1 }],
  ['an unknown field', { prompt: 'x' }], ['an unknown field in a row', { savedTasks: { items: [{ id: 1, name: 'n', lastRunAt: null, description: 'd' }], hasMore: false } }],
  ['time over no reruns', { numbers: { tasksCompleted: 1, savedTaskReruns: 1, filesProduced: 0, handTime: { minutes: 0, reruns: 0 } } }],
])('refuses %s', (_name, patch) => expect(Value.Check(HomeSummarySchema, summary(patch))).toBe(false));
