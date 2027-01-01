// FEAT-123 TASK-005: what stopped the code, every place, and a way to see each line.
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ConversationEvent, ExecutionSummary } from '@automate/core';
import { CodeProblems, useRefusedCode, type RefusedCode } from '../../../components/verification/code-problems';

const mock = vi.hoisted(() => ({ code: vi.fn(), report: vi.fn() }));
vi.mock('../../../api/generation-queries', () => ({ getCodeVersion: mock.code }));
vi.mock('../../../api/verification-queries', () => ({ getVerification: mock.report }));
beforeEach(() => { mock.code.mockReset().mockResolvedValue({ files: [{ id: 1, path: 'main.py', role: 'script', content: 'import os\nimport ctypes\n', byteSize: 24, lineCount: 2, sha256: 'a'.repeat(64) }, { id: 2, path: 'helper.py', role: 'support', content: 'x = 1\n', byteSize: 6, lineCount: 1, sha256: 'b'.repeat(64) }] }); mock.report.mockReset(); });
afterEach(cleanup);
const wrap = (node: ReactNode) => <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>;

const at = '2027-01-01T00:00:00.000Z';
type TestRun = Extract<ConversationEvent, { type: 'test_run_finished' }>;
const blocked: TestRun = { seq: 4, type: 'test_run_finished', attemptId: 1, attempt: 2, outcome: 'blocked', refusalReason: null, testsTotal: null, testsPassed: null, testsFailed: null, droppedLineCount: null, attemptsRemaining: 0, attemptLimit: 3, manifestPresent: null, safeguardRules: ['native_code', 'hidden_route'], safeguardFindings: [{ path: 'main.py', line: 2, rule: 'native_code', name: 'ctypes' }, { path: 'helper.py', line: 1, rule: 'hidden_route', name: null }], at };
const sealed = { seq: 3, type: 'code_version_sealed', codeVersionId: 7, attempt: 2, digest: 'd'.repeat(64), files: [], at } as unknown as ConversationEvent;
const ended = (code: string | null, status: ExecutionSummary['status'] = 'failed'): ExecutionSummary => ({ id: 2, taskId: 1, status, trigger: 'manual', retryOfExecutionId: null, provider: null, model: null, usage: {}, startedAt: at, completedAt: at, durationMs: 1, error: code === null ? null : { code, message: 'm' }, createdAt: at } as ExecutionSummary);
const refusals: (RefusedCode | null)[] = [];
function Probe({ execution, events }: { execution: ExecutionSummary; events: readonly ConversationEvent[] }) { refusals.push(useRefusedCode(execution, events)); return null; }
const refusedIn = (execution: ExecutionSummary, events: readonly ConversationEvent[]) => { refusals.length = 0; render(wrap(<Probe execution={execution} events={events} />)); return refusals.at(-1); };

describe('useRefusedCode', () => {
  it.each(['GENERATION_ATTEMPTS_EXHAUSTED', 'CODE_VERSION_NOT_FINAL'])('reads the last attempt when the AI stopped with %s', (code) => {
    expect(refusedIn(ended(code), [sealed, blocked])).toMatchObject({ codeVersionId: 7, problems: [{ path: 'main.py', line: 2, message: expect.stringContaining('ctypes') }, { path: 'helper.py', line: 1 }], anotherWay: expect.stringMatching(/^Find another way to do this\. The last code tried to load code that is not Python and /) });
  });

  it.each<[string, ExecutionSummary, ConversationEvent[]]>([
    ['the last attempt failed its tests', ended('GENERATION_ATTEMPTS_EXHAUSTED'), [sealed, blocked, { ...blocked, seq: 9, attempt: 3, outcome: 'failed', safeguardRules: undefined, safeguardFindings: undefined } as unknown as ConversationEvent]],
    ['the run ended for another reason', ended('AGENT_RATE_LIMITED'), [sealed, blocked]],
    ['the person cancelled it', ended(null, 'aborted'), [sealed, blocked]],
    ['the code was blocked before findings were kept', ended('GENERATION_ATTEMPTS_EXHAUSTED'), [sealed, { ...blocked, safeguardFindings: undefined } as unknown as ConversationEvent]],
  ])('says nothing when %s', (_name, execution, events) => { expect(refusedIn(execution, events)).toBeNull(); });

  it('reads the checks when they refused the finished code', async () => {
    mock.report.mockResolvedValue({ codeVersionId: 8, findings: [{ checkKey: 'safeguard', ruleCode: 'native_code', message: 'Stopped.', filePath: 'main.py', line: 2 }, { checkKey: 'lint', ruleCode: 'F401', message: 'Unused.', filePath: 'main.py', line: 1 }] });
    const finished = { seq: 9, type: 'verification_finished' } as unknown as ConversationEvent;
    refusedIn(ended('SAFEGUARD_BLOCKED'), [finished]);
    await waitFor(() => expect(refusals.at(-1)).toMatchObject({ codeVersionId: 8, problems: [{ message: 'Stopped.', path: 'main.py', line: 2 }], anotherWay: expect.stringContaining('not Python') }));
  });
});

describe('CodeProblems', () => {
  const many = (count: number): RefusedCode => ({ codeVersionId: 7, anotherWay: 'x', problems: Array.from({ length: count }, (_, index) => ({ message: `Problem ${index + 1}.`, path: 'main.py', line: index + 1 })) });
  const listed = () => within(screen.getByRole('list', { name: 'What the code tried to do' })).getAllByRole('listitem');

  it.each([[20, 20, false], [21, 20, true]])('lists %i problems as %i first', async (total, first, more) => {
    render(wrap(<CodeProblems refused={many(total)} />));
    expect(listed()).toHaveLength(first);
    const all = screen.queryByRole('button', { name: `Show all ${total}` });
    expect(all !== null).toBe(more);
    if (all) { await userEvent.click(all); expect(listed()).toHaveLength(total); expect(screen.queryByRole('button', { name: /^Show all/ })).toBeNull(); }
  });

  it('opens the code at the place that was chosen, in either file', async () => {
    const problems = [{ message: 'One.', path: 'main.py', line: 2 }, { message: 'Two.', path: 'helper.py', line: 1 }];
    render(wrap(<CodeProblems refused={{ codeVersionId: 7, anotherWay: '', problems }} />));
    const marked = () => screen.queryByRole('group', { name: /^Line/ })?.getAttribute('aria-label');
    expect(mock.code).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'main.py, line 2' }));
    await waitFor(() => expect(marked()).toBe('Line 2: import ctypes'));
    await userEvent.click(screen.getByRole('button', { name: 'helper.py, line 1' }));
    await waitFor(() => expect(marked()).toBe('Line 1: x = 1'));
    expect(mock.code).toHaveBeenCalledTimes(1);
  });

  it('names the place without a button when the code is not known, and says when it cannot be loaded', async () => {
    const problems = [{ message: 'One.', path: 'main.py', line: 2 }, { message: 'Two.', path: null, line: null }];
    const view = render(wrap(<CodeProblems refused={{ codeVersionId: null, anotherWay: '', problems }} />));
    expect(listed().map((item) => item.textContent!.trim())).toEqual(['One. main.py, line 2', 'Two.']);
    expect(screen.queryByRole('button')).toBeNull();
    view.unmount();
    mock.code.mockRejectedValue(new Error('gone'));
    render(wrap(<CodeProblems refused={{ codeVersionId: 7, anotherWay: '', problems }} />));
    await userEvent.click(screen.getByRole('button', { name: 'main.py, line 2' }));
    expect((await screen.findByRole('alert')).textContent).toBe('The code could not be loaded.');
  });
});
