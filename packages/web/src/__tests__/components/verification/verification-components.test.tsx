import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { AutoMateError, CHECK_KEYS, ERROR_CODES, RUN_INTENT_CAVEATS, SETTINGS_CHANGED_NOTE, type ApprovalResponse, type Assumption, type ConversationEvent, type ExecutionSummary, type ProviderReadiness, type ReviewResponse, type RunIntentResponse, type ScriptRun, type VerificationReport as Report } from '@automate/core';
import { VerificationReport } from '../../../components/verification/verification-report';
import { RunIntentPanel, type RunIntentPanelProps } from '../../../components/verification/run-intent-panel';
import { TechnicalDetailsContext } from '../../../components/shared/use-technical-details';
import { RunResult } from '../../../components/execution/run-result';
import { ReviewPanel } from '../../../components/review/review-panel';
import { ConversationView } from '../../../components/conversation/conversation-view';
import { GateSection, type GateApi } from '../../../components/verification/gate-section';

afterEach(cleanup);
// Built rather than typed, so a grep of the source for the retired sentence finds nothing — this line included.
const RETIRED_APOLOGY = new RegExp([['next', 'feature'].join(' '), 'coming soon', 'arrives with'].join('|'), 'i');
const readiness = vi.hoisted(() => ({ value: undefined as ProviderReadiness | undefined }));
vi.mock('../../../api/connection-queries', async (original) => ({ ...await original<typeof import('../../../api/connection-queries')>(), useReadiness: () => ({ data: readiness.value }) }));
vi.mock('@tanstack/react-router', () => ({ Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a> }));
afterEach(() => { readiness.value = undefined; });
const at = '2026-09-25T00:00:00.000Z';
const D = 'a'.repeat(64);
const wrap = (node: ReactNode) => <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>;

function report(overrides: Partial<Report> = {}, message = 'Undefined name `x`'): Report {
  return {
    id: 1, executionId: 2, codeVersionId: 3, contentDigest: D, runtimeFingerprint: D,
    runtime: { pythonVersion: '3.12.4', uvVersion: 'uv', platform: 'linux', arch: 'x64', packages: [] }, runtimeDescription: 'Python 3.12.4 on Linux (x64)',
    status: 'passed', blockingCount: 0, advisoryCount: 1, summary: 'No blocking problems found; 1 advisory finding to review.', durationMs: 10, startedAt: at, settledAt: at,
    // Deliberately out of order: the report must render in policy order.
    checks: [...CHECK_KEYS].reverse().map((checkKey) => ({ checkKey, status: 'passed' as const, isBlocking: checkKey === 'tests', summary: `${checkKey} ok`, detail: null, durationMs: 1 })),
    findings: [{ id: 1, checkKey: 'lint', ruleCode: 'F401', severity: 'low', confidence: null, filePath: 'main.py', line: 1, column: 1, message, isBlocking: false }],
    ...overrides,
  };
}
function intent(overrides: Partial<RunIntentResponse['intent']> = {}): RunIntentResponse {
  return {
    intentDigest: D,
    intent: { executionId: 2, codeVersion: { id: 3, shortDigest: 'aaaaaaaaaaaa', contentDigest: D, fileCount: 2, lineCount: 20, entrypoint: 'main.py' }, verificationRunId: 1, summary: 'Totals sales by region.', inputs: [{ uploadId: 1, originalFilename: 'sales.csv', byteSize: 2048, shortSha256: 'cccccccccccc', sheets: [] }], outputs: [{ filename: 'totals.csv', type: 'csv', title: 'Totals', description: 'Per region.' }], access: [], checks: [], verdict: 'All checks passed.', blockingCount: 0, advisoryCount: 0, tests: { total: 3, passed: 3, fixtureRowCount: 200 }, runtime: { fingerprint: D, description: 'Python 3.12.4 on Linux (x64)', packages: [] }, assumptions: [], assumptionsNote: null, asOf: null, caveats: [...RUN_INTENT_CAVEATS], ...overrides },
  };
}
function run(overrides: Partial<ScriptRun> = {}): ScriptRun {
  return { id: 1, executionId: 2, codeVersionId: 3, approvalId: 4, contentDigest: D, runtimeFingerprint: D, status: 'succeeded', exitCode: 0, stdout: 'done', stderr: '', outputTruncated: false, manifestPresent: true, declaredOutputs: [{ filename: 'totals.csv', type: 'csv', title: 'Totals', description: 'Per region.', byteSize: 2048, present: true }], declaredOutputCount: 1, producedOutputCount: 1, outputByteCount: 2048, limitBreached: null, runtimeLockDigest: D, inputs: [], durationMs: 10, startedAt: at, settledAt: at, ...overrides };
}
const approved: ApprovalResponse = { outcome: 'approved', approvalId: 1, runtimeChanges: [], status: 'executing' };

describe('VerificationReport', () => {
  it('renders eight checks in policy order with badges matching is_blocking', () => {
    const { container } = render(<VerificationReport report={report()} />);
    const rows = [...container.querySelectorAll('[data-check]')];
    expect(rows.map((row) => row.getAttribute('data-check'))).toEqual([...CHECK_KEYS]);
    for (const row of rows) expect(within(row as HTMLElement).getByText(row.getAttribute('data-check') === 'tests' ? 'Blocking' : 'Advisory')).toBeTruthy();
    expect(screen.getByText(/Checked against Python 3.12.4 on Linux \(x64\)/)).toBeTruthy();
  });
  it('names the safeguard check, and shows an older report with its seven checks', () => {
    const { container, rerender } = render(<VerificationReport report={report()} />);
    expect(container.querySelector('[data-check="safeguard"]')?.textContent).toContain('The code stays within what Auto-Mate allows');
    const older = report();
    rerender(<VerificationReport report={{ ...older, checks: older.checks.filter(({ checkKey }) => checkKey !== 'safeguard') }} />);
    expect([...container.querySelectorAll('[data-check]')].map((row) => row.getAttribute('data-check'))).toEqual(CHECK_KEYS.filter((key) => key !== 'safeguard'));
  });
  it('reads as a sentence when blocked and offers no way to run', () => {
    render(<VerificationReport report={report({ status: 'failed', blockingCount: 2, summary: "This code can't run yet: 1 high-severity security finding and 1 failing test." })} />);
    expect(screen.getByText("This code can't run yet: 1 high-severity security finding and 1 failing test.")).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run it' })).toBeNull();
  });
});

describe('RunIntentPanel', () => {
  const panel = (data: RunIntentResponse, props: Partial<RunIntentPanelProps> = {}, technical = false) => <TechnicalDetailsContext.Provider value={technical}><RunIntentPanel data={data} report={report()} onDecide={vi.fn(() => Promise.resolve(approved))} onStale={vi.fn()} {...props} /></TechnicalDetailsContext.Provider>;
  const assumption = (over: Partial<Assumption> = {}): Assumption => ({ source: 'stated_by_ai', question: null, answer: 'Refunds count as negative.', technical: false, ...over });
  const text = () => document.body.textContent ?? '';

  it('shows each setting, and says what the checks covered only when one was changed', () => {
    const usual = { label: 'Older than', value: '6 months', usual: '6 months', changed: false };
    const { rerender } = render(panel(intent()));
    expect(screen.queryByText('Settings for this run')).toBeNull();
    rerender(panel(intent({ settings: [usual] })));
    const item = () => within(screen.getByText('Settings for this run').parentElement!).getByRole('listitem').textContent;
    expect(item()).toBe('Older than: 6 months');
    expect(screen.queryByText(SETTINGS_CHANGED_NOTE)).toBeNull();
    rerender(panel(intent({ settings: [{ ...usual, value: '12 months', changed: true }] })));
    expect(item()).toBe('Older than: 12 monthsChanged. Usually 6 months.');
    expect(screen.getByText(SETTINGS_CHANGED_NOTE)).toBeTruthy();
  });
  it('answers the three questions in order, in plain words', () => {
    render(panel(intent({ inputs: [{ uploadId: 1, originalFilename: 'sales.xlsx', byteSize: 2048, shortSha256: 'c', sheets: ['Q1', 'Q2'] }], assumptions: [assumption(), assumption({ source: 'answered_by_you', question: 'Blank regions?', answer: 'Keep them' })] })));
    expect(screen.getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Run this on your file?', 'What it will read', 'What it will make', 'What it will use', 'What was assumed', 'Before you run it']);
    for (const shown of ['sales.xlsx', '2 KB', 'Sheets: Q1, Q2', 'Table (CSV), totals.csv', 'Refunds count as negative.', 'The AI says it assumed this', 'Blank regions? Keep them', 'You chose this']) expect(text()).toContain(shown);
  });

  it.each([[false], [true]])('shows the caveats verbatim, with technical details %s', (technical) => {
    render(panel(intent(), {}, technical));
    expect(within(screen.getByRole('list', { name: 'Before you run it' })).getAllByRole('listitem').map((item) => item.textContent)).toEqual([...RUN_INTENT_CAVEATS]);
  });

  it('keeps digests, the runtime, check names, and file-format facts behind the technical switch', () => {
    const data = intent({ assumptions: [assumption({ source: 'decided_by_app', question: 'Detected delimiter', answer: 'Tab', technical: true })], reuse: { templateName: 'Monthly', revisionNumber: 2, revisionDigestShort: 'dddddddddddd', compatibility: { status: 'compatible', advisories: [] }, runtimeChanges: [] } });
    const technicalText = ['aaaaaaaaaaaa', 'dddddddddddd', 'Python 3.12.4', 'All checks passed.', '3 of 3 tests passed against 200 synthetic rows.', 'Code errors (ruff)', 'Detected delimiter'];
    const view = render(panel(data));
    for (const hidden of technicalText) expect(text()).not.toContain(hidden);
    expect(text()).toContain('Nothing needed to be assumed.');
    view.rerender(panel(data, {}, true));
    for (const shown of technicalText) expect(text()).toContain(shown);
  });

  it('shows the note about a missing record instead of saying nothing was assumed', () => {
    render(panel(intent({ assumptionsNote: 'The AI was not asked.' })));
    expect(text()).toContain('The AI was not asked.');
    expect(text()).not.toContain('Nothing needed to be assumed.');
  });

  it('shows every assumption in full', () => {
    const long = 'x'.repeat(300);
    render(panel(intent({ assumptions: [...Array.from({ length: 11 }, (_, index) => assumption({ answer: `Choice ${index}.` })), assumption({ answer: long })] })));
    expect(screen.getAllByText('The AI says it assumed this')).toHaveLength(12);
    expect(text()).toContain(long);
  });

  it('always shows what is different for a saved task', () => {
    render(panel(intent({ reuse: { templateName: 'Monthly', revisionNumber: 2, revisionDigestShort: 'd', compatibility: { status: 'compatible_with_warnings', advisories: ['The columns are in another order'] }, runtimeChanges: ['pandas changed from 2 to 3'] } })));
    for (const shown of ['Monthly', '(revision 2)', 'The columns are in another order', 'pandas changed from 2 to 3']) expect(text()).toContain(shown);
  });

  it('lets the warnings be read, and keeps Run it disabled until they are', async () => {
    const onDecide = vi.fn(() => Promise.resolve(approved));
    render(panel(intent({ advisoryCount: 1 }), { onDecide }));
    const run = screen.getByRole<HTMLButtonElement>('button', { name: 'Run it' });
    expect(run.disabled).toBe(true);
    expect(document.getElementById(run.getAttribute('aria-describedby')!)?.textContent).toBe('To run it, first confirm you have read the warning.');
    expect(within(screen.getByText('Read the 1 warning').closest('details')!).getByText('Undefined name `x`')).toBeTruthy();
    expect(text()).not.toContain('report above');
    await userEvent.click(screen.getByRole('checkbox', { name: 'I have read the warning' }));
    await userEvent.click(run);
    expect(onDecide).toHaveBeenCalledWith('approved', true);
  });

  it('does not take "I have read them" for warnings that did not load', async () => {
    const onRetryReport = vi.fn();
    render(panel(intent({ advisoryCount: 2 }), { report: undefined, reportFailed: true, onRetryReport }));
    expect(screen.getByRole<HTMLInputElement>('checkbox').disabled).toBe(true);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetryReport).toHaveBeenCalledOnce();
  });

  it.each([['Run it', 'approved'], ['Cancel', 'cancelled']] as const)('sends one decision for a double click on %s', async (name, decision) => {
    const onDecide = vi.fn(() => new Promise<ApprovalResponse>(() => undefined));
    render(panel(intent(), { onDecide }));
    await userEvent.dblClick(screen.getByRole('button', { name }));
    expect(onDecide.mock.calls).toEqual([[decision, false]]);
  });

  it('can be answered again after a failure', async () => {
    const onDecide = vi.fn().mockRejectedValueOnce(new Error('Not saved.')).mockResolvedValueOnce(approved);
    const onStale = vi.fn();
    render(panel(intent(), { onDecide, onStale }));
    await userEvent.click(screen.getByRole('button', { name: 'Run it' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Not saved.');
    expect(onStale).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Run it' }));
    expect(onDecide).toHaveBeenCalledTimes(2);
  });
});

describe('RunResult', () => {
  it('shows the outcome in words, outputs with type and size while they load, and the truncation notice', () => {
    render(<RunResult run={run({ outputTruncated: true })} />);
    expect(screen.getByText('The script finished and produced everything it said it would.')).toBeTruthy();
    expect(screen.getByText(/totals\.csv \(csv, 2 KB\)/)).toBeTruthy();
    // FEAT-109 retired FEAT-107's placeholder: viewing and downloading exist now.
    expect(document.body.textContent).not.toMatch(RETIRED_APOLOGY);
    expect(screen.getByText(/only its beginning and end were kept/)).toBeTruthy();
  });
  it('names the exit code of a failed run', () => {
    render(<RunResult run={run({ status: 'failed', exitCode: 2 })} />);
    expect(screen.getByText('The script stopped with an error (exit code 2).')).toBeTruthy();
  });
});

describe('ReviewPanel', () => {
  const answer = (patch: Partial<ReviewResponse>): ReviewResponse => ({ status: 'rejected', retryExecutionId: null, ...patch } as ReviewResponse);
  async function reject(onReview: Parameters<typeof ReviewPanel>[0]['onReview'], props: Partial<Parameters<typeof ReviewPanel>[0]> = {}) {
    render(<ReviewPanel onReview={onReview} {...props} />);
    await userEvent.click(screen.getByRole('button', { name: "No — here's what's wrong" }));
    await userEvent.type(screen.getByRole('textbox'), 'Exclude refunds');
    await userEvent.dblClick(screen.getByRole('button', { name: 'Try again with this' }));
  }
  it('rejects empty feedback client-side and shows the character limit', async () => {
    const onReview = vi.fn();
    render(<ReviewPanel onReview={onReview} />);
    await userEvent.click(screen.getByRole('button', { name: "No — here's what's wrong" }));
    expect(screen.getByText('0 / 2,000')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Try again with this' }));
    expect(onReview).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toMatch(/Say what was wrong/);
  });
  it('hands a rejection\'s retry id forward, and sends one answer on a double click', async () => {
    let finish!: (value: ReviewResponse) => void;
    const onReview = vi.fn(() => new Promise<ReviewResponse>((resolve) => { finish = resolve; }));
    const onRetried = vi.fn();
    await reject(onReview, { onRetried });
    finish(answer({ retryExecutionId: 9 }));
    await waitFor(() => expect(onRetried).toHaveBeenCalledWith(9));
    expect(onReview.mock.calls).toEqual([['rejected', 'Exclude refunds']]);
  });
  it('accepts once on a double click', async () => {
    const onReview = vi.fn(() => new Promise<ReviewResponse>(() => undefined));
    render(<ReviewPanel onReview={onReview} />);
    await userEvent.dblClick(screen.getByRole('button', { name: 'Yes, this is what I wanted' }));
    expect(onReview.mock.calls).toEqual([['accepted', undefined]]);
  });
  it('still takes the answer without an AI service, and says what happens next', async () => {
    readiness.value = { status: 'unconfigured', problem: null, checkedAt: null };
    const onRetried = vi.fn();
    await reject(vi.fn(() => Promise.resolve(answer({ nextSteps: ['connect_provider'] }))), { onRetried });
    expect(screen.getByText(/Your answer is saved, but a new attempt can't start until one is/)).toBeTruthy();
    expect((await screen.findByRole('status')).textContent).toBe('Your answer is saved. Connect an AI service, then run the task again.');
    expect(onRetried).not.toHaveBeenCalled();
  });
  it('can be answered again after a failure', async () => {
    const onReview = vi.fn().mockRejectedValueOnce(new Error('Not saved.')).mockResolvedValueOnce(answer({}));
    render(<ReviewPanel onReview={onReview} />);
    await userEvent.click(screen.getByRole('button', { name: "No — here's what's wrong" }));
    await userEvent.type(screen.getByRole('textbox'), 'Exclude refunds');
    await userEvent.click(screen.getByRole('button', { name: 'Try again with this' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Not saved.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again with this' }));
    await waitFor(() => expect(onReview).toHaveBeenCalledTimes(2));
  });
});

describe('untrusted content renders as literal text on every surface', () => {
  const PAYLOADS = ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', 'javascript:alert(1)', '=HYPERLINK("http://x")', '+cmd|calc', '-2+3', '@SUM(A1)'];
  function surfaces(payload: string): [string, ReactNode][] {
    const events: ConversationEvent[] = [{ seq: 1, type: 'verification_finished', verificationRunId: 1, codeVersionId: 3, status: 'passed', blockingCount: 0, advisoryCount: 0, summary: payload, runtimeDescription: 'Python 3.12.4 on Linux (x64)', at }];
    return [
      ['the report', <VerificationReport report={report({}, payload)} />],
      ['the intent panel', <RunIntentPanel data={intent({ summary: payload, outputs: [{ filename: 'a.csv', type: 'csv', title: payload, description: payload }], assumptions: [{ source: 'answered_by_you', question: payload, answer: payload, technical: false }] })} report={report({}, payload)} onDecide={vi.fn()} onStale={vi.fn()} />],
      ['the run result', <RunResult run={run({ stdout: payload, declaredOutputs: [{ filename: 'a.csv', type: 'csv', title: payload, description: payload, byteSize: 1, present: true }] })} />],
      ['the transcript', <ConversationView events={events} />],
    ];
  }
  for (const payload of PAYLOADS) {
    it.each(surfaces(payload).map(([name, node]) => [name, node] as const))(`renders ${JSON.stringify(payload)} literally in %s`, async (_name, node) => {
      const { container } = render(node);
      for (const details of container.querySelectorAll('details')) details.open = true;
      expect(container.textContent).toContain(payload);
      expect(container.querySelector('script')).toBeNull();
      expect(container.querySelector('img')).toBeNull();
      for (const anchor of container.querySelectorAll('a')) expect(anchor.getAttribute('href') ?? '').not.toMatch(/^javascript:/i);
      expect(container.querySelector('[onerror]')).toBeNull();
    });
  }
});

describe('GateSection', () => {
  const api = (overrides: Partial<GateApi> = {}): GateApi => ({ getVerification: vi.fn(() => Promise.resolve(report())), getIntent: vi.fn(() => Promise.resolve(intent())), decideApproval: vi.fn(() => Promise.resolve(approved)), ...overrides });
  const finished: ConversationEvent = { seq: 5, type: 'verification_finished', verificationRunId: 1, codeVersionId: 3, status: 'passed', blockingCount: 0, advisoryCount: 0, summary: 'All checks passed.', runtimeDescription: 'Python 3.12.4 on Linux (x64)', at };
  const base: ExecutionSummary = { id: 2, taskId: 1, status: 'verifying', trigger: 'manual', retryOfExecutionId: null, provider: null, model: null, usage: {}, startedAt: at, completedAt: null, durationMs: null, error: null, createdAt: at };
  const waiting = { ...base, status: 'awaiting_approval' as const };
  const blockedReport = () => report({ status: 'failed', blockingCount: 1, summary: 'This code can\'t run yet.', findings: [{ id: 1, checkKey: 'security', ruleCode: 'B602', severity: 'high', confidence: null, filePath: 'main.py', line: 4, column: 1, message: 'It starts another program', isBlocking: true }, { id: 2, checkKey: 'lint', ruleCode: 'F401', severity: 'low', confidence: null, filePath: 'main.py', line: 1, column: 1, message: 'An unused import', isBlocking: false }] });
  it('says it is checking while verifying', () => {
    render(wrap(<GateSection execution={base} events={[]} api={api()} />));
    expect(screen.getByRole('heading', { name: 'Checking the code' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel run' })).toBeTruthy();
  });
  it('sends the same displayed digest with technical details on or off, without loading anything again', async () => {
    const gate = api();
    const at = (technical: boolean) => wrap(<TechnicalDetailsContext.Provider value={technical}><GateSection execution={waiting} events={[finished]} api={gate} /></TechnicalDetailsContext.Provider>);
    const view = render(at(false));
    await screen.findByRole('button', { name: 'Run it' });
    expect(screen.queryByLabelText('Code check results')).toBeNull();
    view.rerender(at(true));
    expect(await screen.findByLabelText('Code check results')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Run it' }));
    expect(gate.decideApproval).toHaveBeenCalledWith(2, { intentDigest: D, decision: 'approved', acknowledgedWarnings: false });
    expect(gate.getIntent).toHaveBeenCalledOnce();
    expect(gate.getVerification).toHaveBeenCalledOnce();
  });
  it('says when the approval cannot be loaded, and tries again', async () => {
    const getIntent = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue(intent());
    render(wrap(<GateSection execution={waiting} events={[finished]} api={api({ getIntent })} />));
    expect(screen.getByText('Loading what this run will do…')).toBeTruthy();
    expect((await screen.findByRole('alert')).textContent).toBe('What this run will do could not be loaded.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Run it' })).toBeTruthy();
  });
  it('loads a changed run again, says so, and needs the warnings read again', async () => {
    const getIntent = vi.fn().mockResolvedValueOnce(intent({ advisoryCount: 1 })).mockResolvedValue({ ...intent({ advisoryCount: 1, summary: 'Changed.' }), intentDigest: 'b'.repeat(64) });
    const onActed = vi.fn();
    render(wrap(<GateSection execution={waiting} events={[finished]} onActed={onActed} api={api({ getIntent, decideApproval: vi.fn(() => Promise.reject(new AutoMateError(ERROR_CODES.APPROVAL_INTENT_MISMATCH, 'Out of date.'))) })} />));
    await waitFor(() => expect(screen.getByRole<HTMLInputElement>('checkbox').disabled).toBe(false));
    await userEvent.click(screen.getByRole('checkbox'));
    await userEvent.click(screen.getByRole('button', { name: 'Run it' }));
    expect(await screen.findByText('Changed.')).toBeTruthy();
    expect(screen.getByText(/changed while the page was open/)).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Run it' }).disabled).toBe(true);
    expect(onActed.mock.calls).toEqual([[true], [false]]);
  });
  it('keeps saying why the run went back to checking', async () => {
    const gate = api({ decideApproval: vi.fn(() => Promise.resolve({ outcome: 'reverify' as const, approvalId: null, runtimeChanges: ['Python changed from 3.12.4 to 3.13.1'], status: 'verifying' as const })) });
    const view = render(wrap(<GateSection execution={waiting} events={[finished]} api={gate} />));
    await userEvent.click(await screen.findByRole('button', { name: 'Run it' }));
    view.rerender(wrap(<GateSection execution={base} events={[finished]} api={gate} />));
    expect(await screen.findByText('Python changed from 3.12.4 to 3.13.1.')).toBeTruthy();
    expect(screen.getByText(/checking the code again before it runs/)).toBeTruthy();
  });
  it('shows what blocked a run with technical details off, and nothing for a run that failed later', async () => {
    const failed = { ...base, status: 'failed' as const };
    const view = render(wrap(<GateSection execution={failed} events={[finished]} api={api({ getVerification: () => Promise.resolve(blockedReport()) })} />));
    expect(await screen.findByText('It starts another program')).toBeTruthy();
    expect(view.container.textContent).toContain("This code can't run yet.");
    expect(view.container.textContent).not.toContain('An unused import');
    expect(view.container.textContent).not.toContain('B602');
    cleanup();
    const later = api();
    const other = render(wrap(<GateSection execution={failed} events={[finished]} api={later} />));
    await waitFor(() => expect(later.getVerification).toHaveBeenCalled());
    expect(other.container.textContent).toBe('');
  });
  it('shows progress with the honest access line while executing, and no gate', () => {
    render(wrap(<GateSection execution={{ ...base, status: 'executing' }} events={[finished]} api={api()} now={Date.parse(at) + 65_000} />));
    expect(screen.getByText(/1 minute 5 seconds so far/)).toBeTruthy();
    expect(screen.getByText('This is running on your computer with the same access this application has.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Run it' })).toBeNull();
  });
  it('leaves the review question to the result it asks about', () => {
    const { container } = render(wrap(<GateSection execution={{ ...base, status: 'awaiting_review' }} events={[finished]} api={api()} />));
    expect(container.textContent).toBe('');
  });
});
