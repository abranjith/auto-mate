// FEAT-125 TASK-004/005: a run that made an app, on its page and in its record.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import type { ConversationEvent, ExecutionStatus, ExecutionSummary, RunRecord } from '@automate/core';
import { ConversationView, describeSubmission } from '../../../components/conversation/conversation-view';
import { RunRecordPanel } from '../../../components/history/run-record-panel';
import { RunResultLead } from '../../../components/history/run-result-lead';
import { fakeApi, renderWithClient } from '../../support/fake-api';
import { AT, candidate, CONNECTED, SENDING } from '../apps/app-fixtures';

const mock = vi.hoisted(() => ({ record: undefined as unknown }));
vi.mock('@tanstack/react-router', async () => ({ ...(await import('../../support/link-double')), useNavigate: () => vi.fn() }));
vi.mock('../../../api/history-queries', () => ({ getRunTimeline: vi.fn(async () => ({ items: [{ id: 9 }] })), useRunRecord: () => ({ data: mock.record, isPending: false }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const submitted: ConversationEvent = { seq: 1, type: 'app_submitted', attempt: 1, passed: true, problemCount: 0, byteSize: 2_048, at: AT };
const execution = (status: ExecutionStatus) => ({ id: 9, taskId: 3, status, trigger: 'manual', error: null, createdAt: AT } as ExecutionSummary);
const record = (status: ExecutionStatus, app: RunRecord['app']) => ({ execution: { ...execution(status), runNumber: 1, errorCode: null, errorMessage: null }, personWords: { guidance: null, reviewFeedback: null }, chain: { previous: null, next: [] }, inputs: [], reuse: null, checks: null, evidence: null, scriptAccount: null, app } as unknown as RunRecord);
function show(status: ExecutionStatus, app: RunRecord['app'], events: ConversationEvent[] = [submitted]) {
  const api = fakeApi({ ...CONNECTED, 'GET /executions/9/app': () => candidate() });
  return { api, ...renderWithClient(<RunResultLead execution={execution(status)} events={events} record={record(status, app)} />) };
}

describe('the result of a run that made an app', () => {
  it('asks for a trial instead of judging a file', async () => {
    show('awaiting_review', null);
    expect(await screen.findByRole('button', { name: 'Try it' })).toBeTruthy();
    expect(screen.queryByText('Did this do what you wanted?')).toBeNull();
  });
  it('asks nothing while the transcript is still on its way', () => {
    show('awaiting_review', null, []);
    expect(screen.getByRole('status').textContent).toBe('Loading the result…');
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('leads to the app once it was kept, without an offer to save or repeat the task', () => {
    const { api } = show('completed', { id: 5, name: '<b>Tips</b>', versionNumber: 2 });
    expect(screen.getByRole('heading', { name: '<b>Tips</b>' }).id).toBe('current-step');
    expect(screen.getByRole('link', { name: 'Open app' }).getAttribute('href')).toBe('/apps/5/open');
    expect(screen.queryByText(/Run it again|Do this again/)).toBeNull();
    expect(document.querySelector('iframe')).toBeNull();
    expect(api.calls).toEqual([]);
  });
  it('says so when the app was deleted later', () => {
    show('completed', { id: null, name: 'Tips', versionNumber: null });
    expect(screen.getByText('You kept this app and deleted it later.')).toBeTruthy();
    expect(screen.queryByRole('link')).toBeNull();
  });
  it('says what another attempt sends after a rejection', async () => {
    show('rejected', { id: null, name: 'Tips', versionNumber: null });
    expect(await screen.findByText(SENDING)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Run again' })).toBeTruthy();
  });
});

describe('an app in the record and the transcript', () => {
  it.each([[{ id: 5, name: 'Tips', versionNumber: 2 }, 'Tips (version 2)', 1], [{ id: null, name: '<b>Tips</b>', versionNumber: null }, '<b>Tips</b>', 0]])('is named in the record: %j', (app, text, links) => {
    mock.record = record('completed', app);
    renderWithClient(<RunRecordPanel executionId={9} />);
    expect(screen.getByText(text)).toBeTruthy();
    expect(screen.queryAllByRole('link')).toHaveLength(links);
  });
  it('has a line for a hand-over, a refusal, and keeping it', () => {
    renderWithClient(<ConversationView events={[{ ...submitted, passed: false, problemCount: 2 } as ConversationEvent, { ...submitted, seq: 2 } as ConversationEvent, { seq: 3, type: 'app_saved', appId: 5, versionNumber: 2, at: AT }]} />);
    expect(screen.getByText('The app had 2 problems, so it went back to the AI.')).toBeTruthy();
    expect(screen.getByText('The AI made an app (2 KB).')).toBeTruthy();
    expect(screen.getByText('You kept the app as version 2.')).toBeTruthy();
    expect(describeSubmission({ passed: false, problemCount: 1, byteSize: 1 })).toBe('The app had 1 problem, so it went back to the AI.');
  });
});
