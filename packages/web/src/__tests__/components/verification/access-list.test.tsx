// FEAT-123 TASK-004: what the code will use, as the approval and a saved task show it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ACCESS_NOT_RECORDED, NO_ACCESS_SENTENCE, type ApprovalResponse, type RunIntentResponse, type ShownAccess } from '@automate/core';
import { AccessList } from '../../../components/verification/access-list';
import { RunIntentPanel, type RunIntentPanelProps } from '../../../components/verification/run-intent-panel';

afterEach(cleanup);
const D = 'a'.repeat(64);
const entry = (over: Partial<ShownAccess> = {}): ShownAccess => ({ kind: 'website', target: 'api.example.com', actions: ['gets'], places: [{ path: 'main.py', line: 3 }], reason: 'Gets the rates.', ...over });
const lines = () => screen.getAllByRole('listitem').map((item) => item.textContent);

describe('AccessList', () => {
  it.each<[string, ShownAccess, string]>([
    ['a website', entry(), 'api.example.com: gets information. This site could receive data from your files.The AI’s reason: “Gets the rates.”'],
    ['a website without encryption', entry({ target: 'http://api.example.com' }), 'api.example.com: gets information. This site could receive data from your files. The connection is not encrypted.The AI’s reason: “Gets the rates.”'],
    ['a folder', entry({ kind: 'folder', target: 'D:\\Reports', actions: ['changes'] }), 'D:\\Reports: changes files. These are your real files, not copies.The AI’s reason: “Gets the rates.”'],
    ['a program without a reason', entry({ kind: 'program', target: 'git', actions: ['starts'], reason: null }), "git: starts this program. Auto-Mate can't see what it does.The AI gave no reason."],
  ])('words %s', (_name, access, text) => {
    render(<AccessList access={[access]} />);
    expect(lines()).toEqual([text]);
  });

  it('keeps the order it is given, and tells "none" apart from "not recorded"', () => {
    const view = render(<AccessList access={[entry(), entry({ target: 'b.example.com' }), entry({ kind: 'program', target: 'git' })]} />);
    expect(screen.getAllByRole('listitem').map((item) => item.querySelector('strong')!.textContent)).toEqual(['api.example.com', 'b.example.com', 'git']);
    view.rerender(<AccessList access={[]} />);
    expect(view.container.textContent).toBe(NO_ACCESS_SENTENCE);
    view.rerender(<AccessList access={null} />);
    expect(view.container.textContent).toBe(ACCESS_NOT_RECORDED);
  });

  it('shows a target and a reason as text, never as markup, also when they are long', () => {
    const target = `${'a'.repeat(188)}.example.com`;
    const hostile = '<img src=x onerror=alert(1)><a href="javascript:alert(1)">x</a>';
    const { container } = render(<AccessList access={[entry({ target, reason: hostile }), entry({ kind: 'program', target: hostile })]} />);
    expect(container.textContent).toContain(target);
    expect(container.textContent).toContain(hostile);
    expect(container.querySelector('img, a')).toBeNull();
  });
});

describe('the approval and what the code uses', () => {
  const approved: ApprovalResponse = { outcome: 'approved', approvalId: 1, runtimeChanges: [], status: 'executing' };
  const reuse = { templateName: 'Monthly', revisionNumber: 1, revisionDigestShort: 'a', compatibility: { status: 'compatible' as const, advisories: [] }, runtimeChanges: [] };
  const show = (access: ShownAccess[] | null, over: Partial<RunIntentResponse['intent']> = {}, props: Partial<RunIntentPanelProps> = {}) => {
    const onDecide = vi.fn(() => Promise.resolve(approved));
    const data = { intentDigest: D, intent: { executionId: 2, codeVersion: { id: 3, shortDigest: 'a', contentDigest: D, fileCount: 1, lineCount: 1, entrypoint: 'main.py' }, verificationRunId: 1, summary: null, inputs: [], outputs: [], access, checks: [], verdict: '', blockingCount: 0, advisoryCount: 0, tests: { total: 1, passed: 1, fixtureRowCount: null }, runtime: { fingerprint: D, description: 'Python', packages: [] }, assumptions: [], assumptionsNote: null, asOf: null, caveats: [], ...over } } satisfies RunIntentResponse;
    render(<RunIntentPanel data={data} onDecide={onDecide} onStale={vi.fn()} {...props} />);
    return onDecide;
  };
  const other = () => screen.queryByRole('button', { name: 'Ask for another way' });

  it('comes after what it will make, and one click still runs it', async () => {
    const onDecide = show([entry()], {}, { onAnotherWay: vi.fn() });
    expect(screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent)).toEqual(['What it will read', 'What it will make', 'What it will use', 'What was assumed', 'Before you run it']);
    expect(screen.queryByRole('checkbox')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Run it' }));
    expect(onDecide.mock.calls).toEqual([['approved', false]]);
  });

  it('asks for another way by cancelling, once, with words that name what to avoid', async () => {
    const onAnotherWay = vi.fn();
    const onDecide = show([entry(), entry({ kind: 'program', target: 'git' })], {}, { onAnotherWay });
    await userEvent.dblClick(other()!);
    expect(onDecide.mock.calls).toEqual([['cancelled', false]]);
    expect(onAnotherWay.mock.calls).toEqual([['Do this without using api.example.com and git.']]);
  });

  it('carries no words on an ordinary cancel', async () => {
    const onAnotherWay = vi.fn();
    show([entry()], {}, { onAnotherWay });
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onAnotherWay.mock.calls).toEqual([[null]]);
  });

  it.each<[string, ShownAccess[] | null, Partial<RunIntentResponse['intent']>]>([
    ['nothing is used', [], {}],
    ['it was not recorded', null, {}],
    ['the code is saved and will not be written again', [entry()], { reuse }],
  ])('offers no other way when %s', (_name, access, over) => {
    show(access, over, { onAnotherWay: vi.fn() });
    expect(other()).toBeNull();
  });
});
