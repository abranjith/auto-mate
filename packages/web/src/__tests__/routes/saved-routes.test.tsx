// FEAT-111 TASK-011/012: the Saved tasks list, one saved task, and running it with another file.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { deferred } from '../support/deferred';
import { type CompatibilityResponse, type DeclaredSetting, type TemplateDetailResponse, type TemplateListResponse, type UploadResponse } from '@automate/core';

const HOSTILE = '<img src=x onerror=alert(1)>';
const mock = vi.hoisted(() => ({ params: {} as Record<string, string>, navigate: vi.fn(), templates: { pages: [] as TemplateListResponse[], hasNextPage: false, fetchNextPage: vi.fn() }, detail: undefined as TemplateDetailResponse | undefined, revision: vi.fn(), refetch: vi.fn(), compatibility: vi.fn(), start: vi.fn(), repair: vi.fn(), remove: vi.fn(), slotUploads: [] as (UploadResponse | null)[] }));
vi.mock('@tanstack/react-router', () => ({
  createFileRoute: () => (options: Record<string, unknown>) => ({ options, useParams: () => mock.params }),
  Link: ({ children }: { children: ReactNode }) => <a href="/x">{children}</a>,
  Outlet: () => null,
  useNavigate: () => mock.navigate,
}));
vi.mock('../../api/template-queries', async () => { const { useReducer } = await import('react'); return {
  useTemplates: () => ({ isPending: false, isError: false, data: { pages: mock.templates.pages }, hasNextPage: mock.templates.hasNextPage, isFetchingNextPage: false, fetchNextPage: mock.templates.fetchNextPage }),
  // Shows the new data after a refetch, as the real query does.
  useTemplate: () => { const [, shown] = useReducer((count: number) => count + 1, 0); return { isPending: false, isError: false, data: mock.detail, refetch: async () => { const result: unknown = await mock.refetch(); shown(); return result; } }; },
  useTemplateRuns: () => ({ isPending: false, data: { pages: [{ items: [] }] }, hasNextPage: false, fetchNextPage: vi.fn() }),
  getTemplateRevision: mock.revision,
  deleteTemplate: mock.remove,
  updateTemplate: vi.fn(),
  restoreRevision: vi.fn(),
  getCompatibility: mock.compatibility,
  startTemplateRun: mock.start,
  startTemplateRepair: mock.repair,
}; });
vi.mock('../../api/task-queries', () => ({ getExecution: vi.fn(() => new Promise(() => undefined)) }));
vi.mock('../../components/saved/slot-composer', () => ({ SlotComposer: ({ position, onChange }: { position: number; onChange: (upload: UploadResponse | null) => void }) => <button type="button" onClick={() => onChange(mock.slotUploads[position] ?? null)}>attach {position + 1}</button> }));
vi.mock('../../components/saved/repair-review', () => ({ RepairReview: ({ instructions }: { instructions: string }) => <p>review: {instructions}</p> }));

const at = '2026-09-26T10:00:00.000Z';
const component = async (path: string) => ((await import(path)) as { Route: { options: { component: () => ReactNode } } }).Route.options.component;
const mount = (Component: () => ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}><Component /></QueryClientProvider>);
const detail = (name = 'Monthly sales'): TemplateDetailResponse => ({
  template: { id: 1, name, description: 'Sum sales by region.', request: 'Sum sales by region.', manualMinutes: null, createdAt: at, updatedAt: at },
  currentRevision: { id: 5, number: 2, createdAt: at, contentDigestShort: 'abc123', summary: HOSTILE, declaredOutputs: [{ filename: 'totals.csv', type: 'csv', title: HOSTILE, description: '' }], settings: [], inputs: [{ position: 0, inputName: '12-sales.csv', label: 'sales_q1.xlsx', format: 'xlsx', sourceSha256: 'a'.repeat(64), declared: true, tables: [{ selector: { kind: 'sheet', name: 'Sheet1' }, columns: [{ name: HOSTILE, position: 0, sourceType: 'decimal', temporalFormat: null, required: true, declaredType: 'decimal' }, { name: 'When', position: 1, sourceType: 'date', temporalFormat: 'DD/MM/YYYY', required: true, declaredType: null }] }] }], rules: [{ inputPosition: 0, table: { kind: 'sheet', name: 'Sheet1' }, column: 'When', kind: 'ambiguous_date_format', answer: 'DD/MM/YYYY', question: HOSTILE }], notes: [{ question: '=HYPERLINK("x")', answer: 'yes' }], runtimeLine: 'Python 3.14.6 on linux · 9 packages', readsWallClock: [{ path: 'main.py', line: 4 }], note: null },
  revisions: [{ id: 5, number: 2, createdAt: at, sourceExecutionId: null, restoredFromRevisionNumber: null, note: 'In the first file, use the column “Total”.' }, { id: 4, number: 1, createdAt: at, sourceExecutionId: 9, restoredFromRevisionNumber: null, note: null }],
  libraries: null,
});
const MONTHS: DeclaredSetting = { name: 'months', label: 'Older than', kind: 'number', default: 6, min: 1, max: 60, integer: true, unit: 'months' };
const REGION: DeclaredSetting = { name: 'region', label: 'Region', kind: 'choice', default: 'all', options: [{ value: 'all', label: 'Every region' }, { value: 'n', label: 'North' }] };
/** The saved task with these settings, at revision `number`. */
const withSettings = (settings: DeclaredSetting[], number = 2): TemplateDetailResponse => { const base = detail(); return { ...base, currentRevision: { ...base.currentRevision, number, settings } }; };
const fits = (revisionNumber: number, digest = 'd'): CompatibilityResponse => { const base = compat('compatible'); return { ...base, digest: digest.repeat(64), report: { ...base.report, revisionNumber } }; };
const compat = (status: CompatibilityResponse['report']['status']): CompatibilityResponse => ({ start: { ready: true, approvedAt: '2027-01-01T12:00:00.000Z', reason: null, access: [] }, digest: 'd'.repeat(64), asOf: { at: 1, date: '2026-09-26', timeZone: 'UTC', source: 'now' }, report: { version: 1, templateId: 1, revisionNumber: 2, contractDigest: 'c'.repeat(64), status, inputs: [], findings: status === 'incompatible' ? [{ code: 'column_missing', severity: 'blocking', inputPosition: 0, sheet: 'Sheet1', column: 'Amount', expected: 'decimal', found: null, suggestion: null }] : [], rules: { applied: 0, notNeeded: 0, conflicts: 0, unrecorded: 0 }, runtime: { revision: 'a', current: 'a', changes: [] }, asOf: { at: 1, date: '2026-09-26', timeZone: 'UTC', source: 'now' } } });

beforeEach(() => {
  mock.navigate.mockReset().mockResolvedValue(undefined); mock.revision.mockReset(); mock.refetch.mockReset().mockImplementation(async () => ({ data: mock.detail })); mock.compatibility.mockReset(); mock.start.mockReset(); mock.repair.mockReset(); mock.remove.mockReset().mockResolvedValue({});
  mock.templates = { pages: [], hasNextPage: false, fetchNextPage: vi.fn() }; mock.detail = detail(); mock.params = { templateId: '1' };
  mock.slotUploads = [{ upload: { id: 30 }, profiles: [{ sheetName: 'Sheet1', sheetIndex: 0, columns: [{ name: 'Total', position: 0 }] }] } as unknown as UploadResponse];
});
afterEach(cleanup);

describe('/saved', () => {
  it('shows the empty state', async () => {
    mount(await component('../../routes/saved.index'));
    expect(screen.getByText('No saved tasks yet. When a run does what you wanted, choose Save this task.')).toBeTruthy();
  });
  it('lists names as text with revision and run counts, and loads more', async () => {
    const user = userEvent.setup();
    mock.templates = { pages: [{ items: [{ id: 1, name: HOSTILE, currentRevisionNumber: 2, revisionCount: 2, runCount: 5, lastRunAt: null, createdAt: at }], nextCursor: 1, hasMore: true }], hasNextPage: true, fetchNextPage: vi.fn() };
    const { container } = mount(await component('../../routes/saved.index'));
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(HOSTILE)).toBeTruthy();
    expect(screen.getByText(/Revision 2 · never run · 5 runs/)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Load more' }));
    expect(mock.templates.fetchNextPage).toHaveBeenCalledTimes(1);
  });
});

describe('/saved/$templateId', () => {
  it('renders every section with untrusted text as literal text and plain type words', async () => {
    const { container } = mount(await component('../../routes/saved.$templateId.index'));
    for (const heading of ['What it expects', 'What it makes', 'Choices it remembers', 'Checked on']) expect(screen.getByRole('heading', { name: heading })).toBeTruthy();
    for (const fold of ['Revisions (2)', 'Runs', 'More about this saved task']) expect(screen.getByText(fold).tagName).toBe('SUMMARY');
    expect(screen.queryByRole('heading', { name: 'What you originally asked' })).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain(HOSTILE);
    expect(container.textContent).toContain('=HYPERLINK("x")');
    expect(screen.getByRole('cell', { name: 'numbers' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'dates' })).toBeTruthy();
    for (const table of screen.getAllByRole('table')) expect(table.closest<HTMLElement>('[role="region"][aria-label^="Columns needed in "]')?.tabIndex).toBe(0);
    expect(screen.getByText(/main.py:4/)).toBeTruthy();
    expect(screen.getByText(/From a task since deleted/)).toBeTruthy();
  });
  it('has one filled button, shows the request once the description was edited, and says where a copy came from', async () => {
    const base = detail();
    mock.detail = { ...base, template: { ...base.template, description: 'Mine' }, revisions: [{ id: 6, number: 3, createdAt: at, sourceExecutionId: null, restoredFromRevisionNumber: 1, note: null }, ...base.revisions] };
    mount(await component('../../routes/saved.$templateId.index'));
    expect(screen.getByRole('heading', { name: 'What you originally asked' }).nextElementSibling?.textContent).toBe('Sum sales by region.');
    expect(screen.getByText(/Restored from revision 1/)).toBeTruthy();
    expect(screen.getByText('Revision 3, in use')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Use this revision again' })).toHaveLength(2);
  });
  it('shows the time by hand only when the person gave one', async () => {
    const Detail = await component('../../routes/saved.$templateId.index');
    mount(Detail);
    expect(screen.queryByText(/By hand/)).toBeNull();
    cleanup();
    mock.detail = { ...detail(), template: { ...detail().template, manualMinutes: 150 } };
    mount(Detail);
    expect(screen.getByText('By hand: 2 hours 30 minutes (your estimate)')).toBeTruthy();
  });
  it('lists what can be changed, as text, and has no such section without settings', async () => {
    const Detail = await component('../../routes/saved.$templateId.index');
    mount(Detail);
    expect(screen.queryByRole('heading', { name: 'What you can change' })).toBeNull();
    cleanup();
    mock.detail = withSettings([MONTHS, { ...REGION, label: HOSTILE }]);
    const { container } = mount(Detail);
    const list = screen.getByRole('heading', { name: 'What you can change' }).nextElementSibling!;
    expect([...list.querySelectorAll('li')].map((item) => item.textContent)).toEqual(['Older than — usually 6 months (1 to 60)', `${HOSTILE} — usually Every region (Every region, North)`]);
    expect(container.querySelector('img')).toBeNull();
  });
  it('forgets what Home showed once the saved task is deleted, and keeps it when that fails', async () => {
    const user = userEvent.setup();
    const client = new QueryClient(); client.setQueryData(['home'], {});
    const Detail = await component('../../routes/saved.$templateId.index');
    render(<QueryClientProvider client={client}><Detail /></QueryClientProvider>);
    await user.click(screen.getByRole('button', { name: 'Delete saved task' }));
    const confirm = () => within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Delete saved task' });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Keep saved task' }));
    mock.remove.mockRejectedValueOnce(new Error('It is in use.'));
    await user.click(confirm());
    expect((await screen.findByRole('alert')).textContent).toBe('It is in use.');
    expect(client.getQueryData(['home'])).toBeDefined();
    const deleted = deferred<object>();
    mock.remove.mockReturnValueOnce(deleted.promise);
    await user.dblClick(confirm());
    expect(mock.remove).toHaveBeenCalledTimes(2);
    deleted.resolve({});
    await waitFor(() => expect(mock.navigate).toHaveBeenCalledWith({ to: '/saved' }));
    expect(client.getQueryData(['home'])).toBeUndefined();
  });
  it('fetches revision code only when Show the code is opened, once', async () => {
    mock.revision.mockResolvedValue({ revision: {}, files: [] });
    const { container } = mount(await component('../../routes/saved.$templateId.index'));
    expect(mock.revision).not.toHaveBeenCalled();
    const details = [...container.querySelectorAll('details')].find((item) => item.querySelector('summary')?.textContent === 'Show the code')!;
    details.open = true; details.dispatchEvent(new Event('toggle'));
    await waitFor(() => expect(mock.revision).toHaveBeenCalledTimes(1));
    expect(mock.revision).toHaveBeenCalledWith(5);
  });
});

describe('/saved/$templateId/run', () => {
  it('checks nothing until every slot has a file, then offers Start with the nothing-sent sentence', async () => {
    const user = userEvent.setup();
    mock.compatibility.mockResolvedValue(compat('compatible'));
    mock.start.mockResolvedValue({ task: { id: 44 }, execution: { id: 45 } });
    mount(await component('../../routes/saved.$templateId.run'));
    expect(screen.getByText(/Choose and analyze a file for every slot/)).toBeTruthy();
    expect(mock.compatibility).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'attach 1' }));
    expect(await screen.findByText("You approved this code on 1 January 2027 and it hasn't changed. It runs as soon as you start it. Nothing is sent to the AI.")).toBeTruthy();
    await user.dblClick(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(mock.start).toHaveBeenCalledTimes(1));
    expect(mock.start).toHaveBeenCalledWith(1, expect.objectContaining({ uploadIds: [30], compatibilityDigest: 'd'.repeat(64) }));
    expect(mock.start.mock.calls[0]![1]).not.toHaveProperty('settings');
    expect(screen.queryByText('Settings for this run')).toBeNull();
    expect(mock.navigate).toHaveBeenCalledWith({ to: '/tasks/$taskId', params: { taskId: '44' } });
  });
  it('has no Start for an incompatible file and asks the mapping question instead', async () => {
    const user = userEvent.setup();
    mock.compatibility.mockResolvedValue(compat('incompatible'));
    mount(await component('../../routes/saved.$templateId.run'));
    await user.click(screen.getByRole('button', { name: 'attach 1' }));
    expect(await screen.findByText(/Which column in your new file holds the same thing\?/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    await user.selectOptions(screen.getByRole('combobox'), 'Total');
    await user.click(screen.getByRole('button', { name: 'Continue to review' }));
    expect(screen.getByText(/review: .*use the column “Total” wherever the saved task used “Amount”/s)).toBeTruthy();
  });
  it('refetches the check when the start is stale, without a second start', async () => {
    const user = userEvent.setup();
    mock.compatibility.mockResolvedValue(compat('compatible'));
    mock.start.mockRejectedValue(Object.assign(new Error('The check changed since you looked. Please look again.'), { code: 'COMPATIBILITY_STALE' }));
    mount(await component('../../routes/saved.$templateId.run'));
    await user.click(screen.getByRole('button', { name: 'attach 1' }));
    await user.click(await screen.findByRole('button', { name: 'Start' }));
    expect(await screen.findByText('The check changed since you looked. Please look again.')).toBeTruthy();
    await waitFor(() => expect(mock.compatibility).toHaveBeenCalledTimes(2));
    expect(mock.start).toHaveBeenCalledTimes(1);
  });
});

describe('/saved/$templateId/run with settings', () => {
  const months = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Older than' });
  const start = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Start' });
  async function open(strict = false) {
    const user = userEvent.setup();
    const Run = await component('../../routes/saved.$templateId.run');
    mount(strict ? () => <StrictMode><Run /></StrictMode> : Run);
    expect(screen.queryByText('Settings for this run')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'attach 1' }));
    await screen.findByRole('button', { name: /^(Start|Continue to review)$/ });
    return user;
  }
  const type = async (user: Awaited<ReturnType<typeof open>>, text: string) => { await user.clear(months()); if (text) await user.type(months(), text); };

  it('sends every value once on a double click, under StrictMode too', async () => {
    mock.detail = withSettings([MONTHS, REGION]); mock.compatibility.mockResolvedValue(fits(2));
    const created = deferred<object>(); mock.start.mockReturnValue(created.promise);
    const user = await open(true);
    await type(user, '12');
    await user.dblClick(start());
    expect(mock.start).toHaveBeenCalledTimes(1);
    expect(mock.start).toHaveBeenCalledWith(1, expect.objectContaining({ settings: { months: 12, region: 'all' } }));
    created.resolve({ task: { id: 44 }, execution: { id: 45 } });
    await waitFor(() => expect(mock.navigate).toHaveBeenCalledTimes(1));
  });

  it('cannot start with a value that is not allowed, and says why', async () => {
    mock.detail = withSettings([MONTHS]); mock.compatibility.mockResolvedValue(fits(2)); mock.start.mockResolvedValue({ task: { id: 44 } });
    const user = await open();
    await type(user, '');
    expect(start().disabled).toBe(true);
    expect(document.getElementById(start().getAttribute('aria-describedby')!)!.textContent).toBe('To start, first fix the settings above.');
    await user.click(start());
    expect(mock.start).not.toHaveBeenCalled();
    await type(user, '60');
    expect(start().disabled).toBe(false);
    expect(start().hasAttribute('aria-describedby')).toBe(false);
  });

  it('shows no settings for a file that does not fit', async () => {
    mock.detail = withSettings([MONTHS]); mock.compatibility.mockResolvedValue(compat('incompatible'));
    await open();
    expect(screen.queryByText('Settings for this run')).toBeNull();
  });

  it.each<[string, DeclaredSetting[], string, boolean]>([
    ['still allows', [MONTHS, REGION], '12', false],
    ['no longer allows', [{ ...MONTHS, max: 10 }], '6', true],
  ])('loads the newer revision when a start is stale, and treats an entry it %s correctly', async (_name, settings, shown, reset) => {
    mock.detail = withSettings([MONTHS]); mock.compatibility.mockResolvedValue(fits(2));
    mock.start.mockRejectedValueOnce(Object.assign(new Error('The check changed.'), { code: 'COMPATIBILITY_STALE' })).mockResolvedValue({ task: { id: 44 } });
    const user = await open();
    await type(user, '12');
    mock.refetch.mockImplementation(async () => { mock.detail = withSettings(settings, 3); return { data: mock.detail }; });
    mock.compatibility.mockResolvedValue(fits(3, 'e'));
    await user.click(start());
    expect((await screen.findByRole('alert')).textContent).toBe('The check changed.');
    await waitFor(() => expect(start()).toBeTruthy());
    expect(months().value).toBe(shown);
    expect(!!screen.queryByText('The saved task changed, so a setting you entered is back at its usual value.')).toBe(reset);
    expect(mock.start).toHaveBeenCalledTimes(1);
    await user.click(start());
    await waitFor(() => expect(mock.start).toHaveBeenCalledTimes(2));
    expect(mock.start.mock.calls[1]![1]).toMatchObject({ compatibilityDigest: 'e'.repeat(64), settings: { months: Number(shown) } });
  });

  it('loads the newer revision when only the fit check knows it', async () => {
    mock.detail = withSettings([MONTHS]); mock.compatibility.mockResolvedValue(fits(3));
    mock.refetch.mockImplementation(async () => { mock.detail = withSettings([REGION], 3); return { data: mock.detail }; });
    await open();
    expect(mock.refetch).toHaveBeenCalled();
    expect(screen.getByRole('combobox', { name: 'Region' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Older than' })).toBeNull();
  });
});

describe('what Start will do', () => {
  const SITE = { kind: 'website' as const, target: 'api.example.com', actions: ['gets' as const], places: [], reason: HOSTILE };
  const open = async (start: CompatibilityResponse['start']) => {
    mock.compatibility.mockResolvedValue({ ...compat('compatible'), start });
    const user = userEvent.setup();
    const view = mount(await component('../../routes/saved.$templateId.run'));
    await user.click(screen.getByRole('button', { name: 'attach 1' }));
    await screen.findByRole('button', { name: 'Start' });
    return view.container.textContent ?? '';
  };

  it('shows what approved code uses and that it runs at once, before the button, with the reason as text', async () => {
    const text = await open({ ready: true, approvedAt: '2027-01-01T12:00:00.000Z', reason: null, access: [SITE] });
    const order = ['What it will use', 'api.example.com', HOSTILE, 'You approved this code on 1 January 2027', 'Start'].map((part) => text.indexOf(part));
    expect(order.every((position, index) => position >= 0 && (index === 0 || position > order[index - 1]!))).toBe(true);
    expect(document.querySelector('img')).toBeNull();
  });

  it('says it will be checked first, and lists nothing that was never recorded', async () => {
    const text = await open({ ready: false, approvedAt: null, reason: 'runtime_changed', access: null });
    expect(text).toContain('This will be checked first, because Python or a library changed.');
    expect(text).not.toContain('What it will use');
  });
});

describe('a saved task whose library was reported (FEAT-123)', () => {
  const held = (reported: string | null, notes: string[] = []): TemplateDetailResponse => ({ ...detail(), libraries: { reported, notes, checkedAt: '2027-01-01T12:00:00.000Z' } });
  const SENTENCE = "A library this task uses, acme-lib, has been reported as malicious. Auto-Mate won't run it.";

  it('offers Repair with AI in place of Start', async () => {
    mock.detail = held('acme-lib');
    mock.compatibility.mockResolvedValue(compat('compatible'));
    mount(await component('../../routes/saved.$templateId.run'));
    await userEvent.click(screen.getByRole('button', { name: 'attach 1' }));
    expect((await screen.findByRole('alert')).textContent).toBe(SENTENCE);
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Repair with AI' }));
    expect(await screen.findByText(/^review:/)).toBeTruthy();
  });

  it('shows another problem as a note and still starts', async () => {
    mock.detail = held(null, ['acme-lib 1.0 now has 1 known security problem.']);
    mock.compatibility.mockResolvedValue(compat('compatible'));
    mount(await component('../../routes/saved.$templateId.run'));
    await userEvent.click(screen.getByRole('button', { name: 'attach 1' }));
    expect(await screen.findByRole('button', { name: 'Start' })).toBeTruthy();
    expect(screen.getByText('acme-lib 1.0 now has 1 known security problem.')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('loads the report when it arrived after the page was opened', async () => {
    mock.compatibility.mockResolvedValue(compat('compatible'));
    mock.start.mockRejectedValue(Object.assign(new Error(SENTENCE), { code: 'LIBRARY_REPORTED' }));
    mock.refetch.mockImplementation(async () => { mock.detail = held('acme-lib'); return { data: mock.detail }; });
    mount(await component('../../routes/saved.$templateId.run'));
    await userEvent.click(screen.getByRole('button', { name: 'attach 1' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Start' }));
    expect(await screen.findByRole('button', { name: 'Repair with AI' })).toBeTruthy();
  });

  it('says so on the saved task itself, with the date', async () => {
    mock.detail = held('acme-lib');
    mount(await component('../../routes/saved.$templateId.index'));
    expect(screen.getByRole('region', { name: 'Library reports' }).textContent).toContain(`${SENTENCE}Choose Run with another file, then Repair with AI`);
    expect(screen.getByText('Looked up on 1 January 2027.')).toBeTruthy();
  });
});
