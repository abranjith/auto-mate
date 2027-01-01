import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render as renderPlain, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  AutoMateError,
  ERROR_CODES,
  SAMPLES,
  UPLOAD_LIMIT_DEFAULTS,
  uploadLimitMessage,
  uploadTooLargeMessage,
  type ProviderReadiness,
  type UploadResponse,
} from '@automate/core';
import type { UploadProgress } from '../../../api/upload-mutations';
import { TaskComposer } from '../../../components/conversation/task-composer';
import { TaskDraftProvider, useTaskDraft } from '../../../components/conversation/task-draft';
import { fileOf, uploadResponse } from '../ingestion/upload-fixtures';

interface PendingUpload {
  file: File;
  onProgress: (progress: UploadProgress) => void;
  resolve: (value: UploadResponse) => void;
  reject: (error: unknown) => void;
}

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  mutation: {
    mutate: vi.fn(),
    isPending: false,
    isError: false,
    error: null as unknown,
  },
  uploads: [] as PendingUpload[],
  uploadAsync: vi.fn(),
  deleteUpload: vi.fn(),
  getPreview: vi.fn(),
  grantConsent: vi.fn(),
  readiness: undefined as ProviderReadiness | undefined,
}));
vi.mock('../../../api/connection-queries', () => ({ useReadiness: () => ({ data: mocks.readiness }), refreshConnection: vi.fn() }));
vi.mock('../../../api/task-queries', () => ({
  useCreateTask: () => mocks.mutation,
}));
vi.mock('../../../api/upload-mutations', () => ({
  useUploadFile: () => ({ mutateAsync: mocks.uploadAsync }),
  useDeleteUpload: () => ({ mutate: mocks.deleteUpload }),
}));
vi.mock('../../../api/disclosure-queries', () => ({
  getDisclosurePreview: mocks.getPreview,
  grantDisclosureConsent: mocks.grantConsent,
}));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => mocks.navigate,
  Link: ({ to, search, children }: { to: string; search?: { step?: string }; children: ReactNode }) => <a href={search?.step ? `${to}?step=${search.step}` : to}>{children}</a>,
}));
/** Render inside the draft, which lives above the pages. */
const render = (node: ReactNode) => renderPlain(node, { wrapper: ({ children }) => <QueryClientProvider client={new QueryClient()}><TaskDraftProvider>{children}</TaskDraftProvider></QueryClientProvider> });
beforeEach(() => {
  mocks.mutation.mutate = vi.fn();
  mocks.mutation.isPending = false;
  mocks.mutation.isError = false;
  mocks.mutation.error = null;
  mocks.navigate.mockReset();
  mocks.readiness = undefined;
  mocks.uploads = [];
  mocks.deleteUpload.mockReset();
  mocks.uploadAsync.mockReset();
  mocks.getPreview.mockReset();
  mocks.grantConsent.mockReset();
  mocks.getPreview.mockImplementation((uploadIds: number[]) => Promise.resolve({ uploadIds, text: 'approved text', digest: 'a'.repeat(64), byteSize: 13, provider: 'test', model: 'fake', truncations: [], required: [], defaults: [], notices: [], hasCoordinates: false }));
  mocks.grantConsent.mockResolvedValue({ id: 7, payloadDigest: 'a'.repeat(64), provider: 'test', model: 'fake', byteSize: 13, scopeContext: true, scopeDiagnostics: true, grantedAt: new Date().toISOString() });
  mocks.uploadAsync.mockImplementation(
    ({ file, onProgress }: { file: File; onProgress: PendingUpload['onProgress'] }) =>
      new Promise<UploadResponse>((resolve, reject) => mocks.uploads.push({ file, onProgress, resolve, reject })),
  );
});
afterEach(cleanup);

const dropZone = () => screen.getByTestId('file-drop-zone');
const drop = (...files: File[]) => fireEvent.drop(dropZone(), { dataTransfer: { files } });
const startButton = () => screen.getByRole('button', { name: /start task|starting|continue/i }) as HTMLButtonElement;
async function settle(index: number, id: number) {
  await act(async () => mocks.uploads[index]!.resolve(uploadResponse(undefined, { id, originalFilename: mocks.uploads[index]!.file.name })));
}

describe('TaskComposer', () => {
  it('does not take focus, and validates whitespace', async () => {
    const user = userEvent.setup();
    render(<TaskComposer />);
    const field = screen.getByRole('textbox', { name: /what would you like/i });
    expect(document.activeElement).toBe(document.body);
    expect(screen.getByText('Say what you want first.').id).toBe(startButton().getAttribute('aria-describedby'));
    expect(startButton().disabled).toBe(true);
    await user.type(field, '   ');
    expect(startButton().disabled).toBe(true);
    await user.type(field, 'do it');
    expect(startButton().disabled).toBe(false);
  });

  it('renders a correctly labelled file input for the three accepted extensions (replaces the FEAT-103 no-attachment tripwire)', () => {
    const { container } = render(<TaskComposer />);
    const input = screen.getByLabelText('Your CSV or Excel files (optional)') as HTMLInputElement;
    expect(container.querySelectorAll('input[type="file"]')).toHaveLength(1);
    expect(input.accept).toBe('.csv,.tsv,.xlsx');
  });

  it('submits a trimmed text-only prompt once and supports Ctrl+Enter', async () => {
    const user = userEvent.setup();
    render(<TaskComposer />);
    await user.type(screen.getByRole('textbox'), '  hello  ');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(mocks.mutation.mutate).toHaveBeenCalledTimes(1);
    expect(mocks.mutation.mutate).toHaveBeenCalledWith({ prompt: 'hello', timeZone: expect.any(String) }, expect.any(Object));
    await user.dblClick(startButton());
    expect(mocks.mutation.mutate).toHaveBeenCalledTimes(1);
  });

  it('renders specific cap failures without clearing input, then clears the draft and opens the task', async () => {
    const user = userEvent.setup();
    mocks.mutation.isError = true;
    mocks.mutation.error = new AutoMateError(ERROR_CODES.EXECUTION_LIMIT_REACHED, 'raw');
    render(<TaskComposer />);
    const field = screen.getByRole('textbox') as HTMLTextAreaElement;
    await user.type(field, 'keep me');
    expect(screen.getByRole('alert').textContent).toContain('Another task is already running');
    expect(field.value).toBe('keep me');
    await user.click(startButton());
    const options = mocks.mutation.mutate.mock.calls[0]?.[1] as { onSuccess(value: { task: { id: number } }): void };
    act(() => options.onSuccess({ task: { id: 42 } }));
    expect(mocks.navigate).toHaveBeenCalled();
    expect(field.value).toBe('');
  });

  it('uploads a dropped file once, and three dropped files three times', () => {
    render(<TaskComposer />);
    drop(fileOf('a.csv'));
    expect(mocks.uploadAsync).toHaveBeenCalledTimes(1);
    expect(mocks.uploads[0]!.file.name).toBe('a.csv');
    drop(fileOf('b.csv'), fileOf('c.csv'), fileOf('d.xlsx'));
    expect(mocks.uploadAsync).toHaveBeenCalledTimes(4);
  });

  it('refuses a sixth file client-side with the cap message and sends no request', () => {
    render(<TaskComposer />);
    drop(...['1', '2', '3', '4', '5'].map((name) => fileOf(`${name}.csv`)));
    drop(fileOf('6.csv'));
    expect(mocks.uploadAsync).toHaveBeenCalledTimes(5);
    expect(screen.getByRole('alert').textContent).toContain(uploadLimitMessage(6, UPLOAD_LIMIT_DEFAULTS.maxFilesPerTask));
  });

  it('refuses an oversized file with the same message the server uses', () => {
    render(<TaskComposer />);
    const size = UPLOAD_LIMIT_DEFAULTS.maxUploadBytes + 1;
    drop(fileOf('big.csv', size));
    expect(mocks.uploadAsync).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain(uploadTooLargeMessage(size, UPLOAD_LIMIT_DEFAULTS.maxUploadBytes));
  });

  it('shows determinate transfer progress, then the indeterminate analyzing state', () => {
    render(<TaskComposer />);
    drop(fileOf('a.csv', 100));
    act(() => mocks.uploads[0]!.onProgress({ phase: 'transferring', loaded: 40, total: 100 }));
    const bar = screen.getByLabelText('Upload progress') as HTMLProgressElement;
    expect(bar.getAttribute('value')).toBe('40');
    expect(screen.getByText('Uploading… 40%')).toBeTruthy();
    act(() => mocks.uploads[0]!.onProgress({ phase: 'analyzing' }));
    expect((screen.getByLabelText('Analyzing the file') as HTMLProgressElement).hasAttribute('value')).toBe(false);
    expect(screen.getByText('Analyzing on this computer…')).toBeTruthy();
  });

  it('blocks submit while an upload is in flight, then submits the ready upload ids', async () => {
    const user = userEvent.setup();
    render(<TaskComposer />);
    await user.type(screen.getByRole('textbox'), 'Summarize');
    drop(fileOf('a.csv'), fileOf('b.csv'));
    expect(startButton().disabled).toBe(true);
    await settle(0, 11);
    expect(startButton().disabled).toBe(true);
    await settle(1, 12);
    expect(startButton().disabled).toBe(false);
    await user.click(startButton());
    await user.click(await screen.findByRole('button', { name: /approve and start/i }));
    await waitFor(() => expect(mocks.mutation.mutate).toHaveBeenCalledWith({ prompt: 'Summarize', uploadIds: [11, 12], disclosureAck: { consentId: 7, payloadDigest: 'a'.repeat(64) }, preflightDecisions: [], timeZone: expect.any(String) }, expect.any(Object)));
  });

  it('says what the requested map cannot show before anything is sent, and keeps the request in the browser', async () => {
    const user = userEvent.setup();
    render(<TaskComposer />);
    await user.type(screen.getByRole('textbox'), 'Show them on a map');
    drop(fileOf('a.csv'));
    await settle(0, 11);
    await user.click(startButton());
    expect(await screen.findByText(/^You asked for a map, but Auto-Mate did not find latitude and longitude columns/)).toBeTruthy();
    expect(mocks.getPreview.mock.calls).toEqual([[[11]]]);
    expect(mocks.grantConsent).not.toHaveBeenCalled();
    expect(mocks.mutation.mutate).not.toHaveBeenCalled();
  });

  it('says what is possible without a file, next to the request, only while there is none', async () => {
    const user = userEvent.setup();
    render(<TaskComposer />);
    const described = () => { const id = screen.getByRole('textbox').getAttribute('aria-describedby'); return id && document.getElementById(id)?.textContent; };
    const note = "Without a file, Auto-Mate can answer in words or make a small app, but can't make a file. Attach a CSV or Excel file to get a table, chart, or report.";
    expect(described()).toBe(note);
    drop(fileOf('a.csv'));
    await settle(0, 21);
    expect(screen.queryByText(note)).toBeNull();
    expect(described()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Remove a.csv' }));
    expect(described()).toBe(note);
    await user.type(screen.getByRole('textbox'), 'Go');
    expect(startButton().disabled).toBe(false);
  });

  it('removes a file: the delete mutation runs and its id is no longer submitted', async () => {
    const user = userEvent.setup();
    render(<TaskComposer />);
    await user.type(screen.getByRole('textbox'), 'Go');
    drop(fileOf('a.csv'), fileOf('b.csv'));
    await settle(0, 21);
    await settle(1, 22);
    await user.click(screen.getByRole('button', { name: 'Remove a.csv' }));
    expect(mocks.deleteUpload).toHaveBeenCalledWith(21);
    await user.click(startButton());
    await user.click(await screen.findByRole('button', { name: /approve and start/i }));
    await waitFor(() => expect(mocks.mutation.mutate).toHaveBeenCalledWith({ prompt: 'Go', uploadIds: [22], disclosureAck: { consentId: 7, payloadDigest: 'a'.repeat(64) }, preflightDecisions: [], timeZone: expect.any(String) }, expect.any(Object)));
  });

  it('renders a failed upload\'s plain-English message, keeps the others, and retries', async () => {
    const user = userEvent.setup();
    render(<TaskComposer />);
    drop(fileOf('good.csv'), fileOf('bad.csv'));
    await settle(0, 31);
    await act(async () => mocks.uploads[1]!.reject(new AutoMateError('PARSE_FAILED', 'This file could not be read (line 4). A quoted value starts on this line and is never closed.')));
    expect(screen.getByText(/line 4\)\. A quoted value/)).toBeTruthy();
    expect(screen.getByText('good.csv')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(mocks.uploadAsync).toHaveBeenCalledTimes(3);
    expect(mocks.uploads[2]!.file.name).toBe('bad.csv');
    await waitFor(() => expect(screen.queryByText(/line 4\)/)).toBeNull());
  });

  it('puts the file first, then the request, then the button, and names the button after what comes next', async () => {
    render(<TaskComposer />);
    const input = screen.getByLabelText('Your CSV or Excel files (optional)');
    const request = screen.getByRole('textbox');
    expect(input.compareDocumentPosition(request) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(request.compareDocumentPosition(startButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(startButton().textContent).toBe('Start task');
    expect(screen.getByRole('link', { name: 'No file handy? Try a sample' }).getAttribute('href')).toBe('/setup?step=sample');
    drop(fileOf('a.csv'));
    expect(startButton().textContent).toBe('Continue');
    expect(screen.queryByText(/No file handy/)).toBeNull();
  });

  it('keeps the request but cannot start without an AI service, not even with the keyboard', async () => {
    const user = userEvent.setup();
    mocks.readiness = { status: 'unconfigured', problem: null, checkedAt: null };
    render(<TaskComposer notice={<p>first use</p>} />);
    await user.type(screen.getByRole('textbox'), 'hello');
    await user.keyboard('{Control>}{Enter}{/Control}');
    expect(startButton().disabled).toBe(true);
    expect(document.getElementById(startButton().getAttribute('aria-describedby')!)?.textContent).toContain('What you type here is kept');
    expect(mocks.mutation.mutate).not.toHaveBeenCalled();
    expect(screen.queryByText('first use')).toBeNull();
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('hello');
  });

  it('can start while the last check failed, because it may be fixed by now', async () => {
    mocks.readiness = { status: 'failing', problem: 'refused', checkedAt: '2026-01-01T00:00:00.000Z' };
    render(<TaskComposer />);
    await userEvent.type(screen.getByRole('textbox'), 'hello');
    expect(screen.getByText('The AI service did not accept the request.')).toBeTruthy();
    expect(startButton().disabled).toBe(false);
  });

  it('sends the id of a sample while its file is attached, and not after it is removed', async () => {
    const user = userEvent.setup();
    /** Load the first sample the way setup does. */
    function Load() { const draft = useTaskDraft(); return <button onClick={() => draft.loadSample(SAMPLES[0]!, fileOf('potholes.csv'))}>load{draft.hasOwnWork ? ' own' : ''}</button>; }
    render(<><Load /><TaskComposer /></>);
    await user.click(screen.getByRole('button', { name: 'load' }));
    expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(SAMPLES[0]!.request);
    await settle(0, 5);
    await user.click(startButton());
    await user.click(await screen.findByRole('button', { name: 'Approve and start' }));
    await waitFor(() => expect(mocks.mutation.mutate).toHaveBeenCalledWith(expect.objectContaining({ sampleId: 'potholes', uploadIds: [5] }), expect.any(Object)));
    cleanup();
    render(<><Load /><TaskComposer /></>);
    await user.click(screen.getByRole('button', { name: 'load' }));
    await settle(1, 6);
    await user.click(screen.getByRole('button', { name: 'Remove potholes.csv' }));
    await user.click(startButton());
    expect(mocks.mutation.mutate).toHaveBeenLastCalledWith(expect.not.objectContaining({ sampleId: expect.anything() }), expect.any(Object));
  });
});

describe('ideas for a file', () => {
  const ideas = () => screen.queryByRole('heading', { name: /Ideas for this/ });
  it('appear once every file is analyzed, and fill the request without starting anything', async () => {
    const user = userEvent.setup();
    render(<TaskComposer />);
    expect(ideas()).toBeNull();
    drop(fileOf('a.csv'), fileOf('b.csv'));
    await settle(0, 1);
    expect(ideas()).toBeNull();
    await settle(1, 2);
    const section = ideas()!.closest('section')!;
    await user.click(section.querySelector('button')!);
    const request = screen.getByRole('textbox') as HTMLTextAreaElement;
    expect(request.value.length).toBeGreaterThan(10);
    expect(mocks.getPreview).not.toHaveBeenCalled();
    const other = section.querySelectorAll('button')[1];
    if (other) { const before = request.value; await user.click(other); expect(request.value).not.toBe(before); }
  });
  it("asks before it replaces the person's own words", async () => {
    const user = userEvent.setup();
    render(<TaskComposer />);
    const request = screen.getByRole('textbox') as HTMLTextAreaElement;
    await user.type(request, 'my own words');
    drop(fileOf('a.csv'));
    await settle(0, 1);
    const first = ideas()!.closest('section')!.querySelector('button')!;
    await user.click(first);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep mine' }));
    await user.click(screen.getByRole('button', { name: 'Keep mine' }));
    expect(request.value).toBe('my own words');
    await user.click(first);
    await user.click(screen.getByRole('button', { name: 'Replace' }));
    expect(request.value).not.toBe('my own words');
    expect(screen.queryByText('Replace what you wrote?')).toBeNull();
  });
});
