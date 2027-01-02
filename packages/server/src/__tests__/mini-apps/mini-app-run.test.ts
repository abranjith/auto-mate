import { afterEach, describe, expect, it } from 'vitest';
import { NO_FILE_SYSTEM_PROMPT, renderAppContract, type UnnumberedConversationEvent } from '@automate/core';
import { ExecutionRepository } from '../../db/repositories/execution-repository';
import { createGenerationHarness, COMPLETED, type GenerationHarness, type HarnessOptions } from '../support/generation-harness';
import { ANSWER, BROKEN_HTML, appHtml, session, startMiniApps, submitStep, type MiniApps } from '../support/mini-app-harness';

const open: { dispose(): Promise<void> }[] = []; const apps: MiniApps[] = [];
afterEach(async () => { for (const h of open.splice(0)) await h.dispose(); for (const app of apps.splice(0)) await app.close(); });
async function harness(options: HarnessOptions = {}): Promise<GenerationHarness> {
  const h = await createGenerationHarness({ files: [], prompt: 'Make me a tip calculator', onHandOff: () => undefined, ...options });
  open.push(h);
  return h;
}
const submitted = (h: GenerationHarness) => h.transcript().filter((event): event is Extract<UnnumberedConversationEvent, { type: 'app_submitted' }> & { seq: number } => event.type === 'app_submitted');
const candidates = (h: GenerationHarness) => h.store.connection.client.prepare('select attempt, status, problems, html, byte_size byteSize, base_version_number base from mini_app_candidate order by id').all();
const count = (h: GenerationHarness, table: string) => (h.store.connection.client.prepare(`select count(*) n from ${table}`).get() as { n: number }).n;

describe('a run without files', () => {
  it('stops for the person when a file passes, and holds no slot', async () => {
    const handedOff: string[] = [];
    const h = await harness({ steps: () => [submitStep()], onHandOff: (row) => handedOff.push(row.status) });
    expect((await h.run()).status).toBe('awaiting_review');
    expect(h.registry.activeCount()).toBe(0);
    expect(candidates(h)).toEqual([{ attempt: 1, status: 'passed', problems: '[]', html: appHtml(), byteSize: appHtml().length, base: null }]);
    expect(submitted(h)).toEqual([expect.objectContaining({ attempt: 1, passed: true, problemCount: 0, byteSize: appHtml().length })]);
    expect(handedOff).toEqual(['awaiting_review']);
  });

  it('sends the rules, the no-file prompt, and one more tool', async () => {
    const h = await harness({ steps: () => [submitStep()] });
    await h.run();
    expect(h.provider.sessions[0]!.prompts).toEqual([`[USER REQUEST]\nMake me a tip calculator\n\n[APPLICATION CONTEXT]\n${renderAppContract({ attemptLimit: 3, existing: false })}`]);
    expect(h.provider.opened[0]!.systemPrompt).toBe(NO_FILE_SYSTEM_PROMPT);
    expect(h.provider.opened[0]!.customTools!.map(({ name }) => name)).toEqual(['request_clarification', 'submit_app']);
  });

  it('tells the AI what to fix, and takes the second file', async () => {
    const h = await harness({ steps: () => [submitStep(BROKEN_HTML), submitStep()] });
    expect((await h.run()).status).toBe('awaiting_review');
    expect(candidates(h)).toMatchObject([{ attempt: 1, status: 'refused', problems: '["browser_storage","form_or_dialog"]' }, { attempt: 2, status: 'passed' }]);
    const answer = JSON.stringify(h.provider.sessions[0]!.toolResults[0]!.output);
    expect(answer).toContain('automate.save()');
    expect(answer).toContain('\\"attemptsLeft\\":2');
  });

  it('fails after the last try, and a further file adds no row', async () => {
    const h = await harness({ steps: () => Array.from({ length: 5 }, () => submitStep(BROKEN_HTML)) });
    expect(await h.run()).toMatchObject({ status: 'failed', errorCode: 'MINI_APP_NOT_READY', errorMessage: expect.stringContaining('3 times') });
    expect(candidates(h)).toHaveLength(3);
    expect(JSON.stringify(h.provider.sessions[0]!.toolResults[3]!.output)).toContain('All 3 tries are used');
  });

  it('counts tries from the database, so earlier ones are not forgotten', async () => {
    const h = await harness({ steps: () => [submitStep()] });
    for (let n = 0; n < 3; n += 1) h.miniApps.candidates.add({ executionId: h.execution.id, status: 'refused', name: 'a', summary: 'b', html: '', sha256: 'a'.repeat(64), byteSize: 0, problems: ['too_large'], baseVersionNumber: null });
    expect((await h.run()).status).toBe('failed');
    expect(candidates(h)).toHaveLength(3);
  });

  it('refuses another file once one passed', async () => {
    const h = await harness({ steps: () => [submitStep(), submitStep(appHtml('second'))] });
    await h.run();
    expect(candidates(h)).toHaveLength(1);
    expect(JSON.stringify(h.provider.sessions[0]!.toolResults[1]!.output)).toContain('already accepted');
  });

  it('keeps only the size of a file that is too large', async () => {
    const h = await harness({ steps: () => [submitStep(`<!doctype html><p>${'é'.repeat(140_000)}</p>`)] });
    expect((await h.run()).status).toBe('failed');
    expect(candidates(h)).toEqual([expect.objectContaining({ html: '', byteSize: 280_022, problems: '["too_large"]' })]);
  });

  it.each([['a blank name', { name: '  ' }], ['a name of 81 characters', { name: 'n'.repeat(81) }], ['a blank summary', { summary: ' ' }], ['a summary of 501 characters', { summary: 's'.repeat(501) }]])('does not accept %s', async (_, details) => {
    const h = await harness({ steps: () => [submitStep(appHtml(), details)] });
    expect((await h.run()).status).toBe('completed');
    expect(candidates(h)).toHaveLength(0);
  });

  it('ends as an answer when nothing is submitted', async () => {
    const h = await harness({ scripts: () => [ANSWER] });
    expect((await h.run()).status).toBe('completed');
    expect(h.transcript().some((event) => event.type === 'assistant_text' && event.text === 'About 15 percent.')).toBe(true);
  });
});

describe('how a run without files is stopped', () => {
  const never = new Promise<void>(() => undefined);
  it('fails at the time limit, also after a file passed', async () => {
    const h = await harness({ limits: { timeoutMs: 20 }, steps: () => [submitStep(), { until: never }] });
    expect(await h.run()).toMatchObject({ status: 'failed', errorCode: 'GENERATION_TIMEOUT' });
  });

  it('fails at the cost limit between turns', async () => {
    const h = await harness({ limits: { maxCostUsd: 1 }, steps: () => [{ event: { type: 'turn_finished', usage: { turns: 1, costUsd: 2 }, at: 'x' } }, { until: never }] });
    expect(await h.run()).toMatchObject({ status: 'failed', errorCode: 'GENERATION_COST_LIMIT' });
  });

  it('is cancelled by the person, and takes no file afterwards', async () => {
    const h = await harness({ steps: () => [{ until: never }] });
    const running = h.run();
    await new Promise((resolve) => setTimeout(resolve, 10));
    await h.registry.abort(h.execution.id);
    expect((await running).status).toBe('aborted');
    const tool = h.provider.opened[0]!.customTools!.find(({ name }) => name === 'submit_app')!;
    expect(await tool.execute({ name: 'a', summary: 'b', html: appHtml() } as never, { executionId: '1', callId: '1' })).toMatchObject({ accepted: false, message: expect.stringContaining('stopped') });
    expect(candidates(h)).toHaveLength(0);
  });

  it('fails when the AI service fails after a file passed', async () => {
    const h = await harness({ scripts: () => [{ events: [], steps: [submitStep(), { event: { type: 'failed', error: { code: 'AGENT_PROVIDER_UNAVAILABLE', message: 'Unavailable.' }, at: 'x' } }], result: { ...COMPLETED, outcome: 'failed' } }] });
    expect(await h.run()).toMatchObject({ status: 'failed', errorCode: 'AGENT_PROVIDER_UNAVAILABLE' });
  });

  it('does not count the time the person takes to answer a question', async () => {
    const time = { now: Date.now() };
    const h = await harness({ clock: () => time.now });
    const built = await h.miniApps.strategy.buildRun(h.task, h.execution);
    const before = built.lifecycle!.timeRemainingMs!();
    built.lifecycle!.onStatusChanged!('waiting');
    time.now += 3_600_000;
    built.lifecycle!.onStatusChanged!('generating');
    expect(built.lifecycle!.timeRemainingMs!()).toBe(before);
    time.now += 1_000;
    expect(built.lifecycle!.timeRemainingMs!()).toBe(before - 1_000);
  });
});

describe('what stays private and what stays put', () => {
  it('puts no HTML, name, or summary into an event or a log line', async () => {
    const logLines: string[] = [];
    const h = await harness({ logLines, steps: () => [submitStep(BROKEN_HTML.replace('<form>', '<form>HTML-SENTINEL')), submitStep(appHtml(), { name: 'NAME-SENTINEL', summary: 'SUMMARY-SENTINEL' })] });
    await h.run();
    const events = JSON.stringify(h.store.connection.client.prepare('select payload from conversation_event').all());
    expect(events).not.toContain('SENTINEL');
    expect(logLines.join('')).not.toContain('SENTINEL');
    expect(logLines.filter((line) => line.includes('app submitted'))).toHaveLength(2);
  });

  it('keeps the file and the waiting run over a restart', async () => {
    const h = await harness({ steps: () => [submitStep()] });
    await h.run();
    h.registry.reconcileOnStartup();
    expect(new ExecutionRepository(h.store.connection).getById(h.execution.id)!.status).toBe('awaiting_review');
    expect(h.miniApps.candidates.findPassed(h.execution.id)!.html).toBe(appHtml());
  });

  it('leaves a task with a file exactly as it was', async () => {
    const h = await createGenerationHarness({ onHandOff: () => undefined }); open.push(h);
    const wrapped = await h.miniApps.strategy.buildRun(h.task, h.execution);
    expect(wrapped.customTools.map(({ name }) => name)).toEqual(['request_clarification', 'write_script', 'write_test', 'run_tests', 'finalize_script', 'request_library']);
    expect(wrapped.prompt).toBe((await h.strategy.buildRun(h.task, h.execution)).prompt);
    expect(wrapped.prompt).not.toContain('APP RULES');
  });

  it('over HTTP ends at the review, with no script, check, or program', async () => {
    const app = await startMiniApps(); apps.push(app);
    const id = await app.ask('Make me a tip calculator', session(submitStep()));
    expect(app.h.repos.executions.getById(id)!.status).toBe('awaiting_review');
    for (const table of ['code_version', 'verification_run', 'script_run', 'generation_attempt']) expect(count(app.h, table), table).toBe(0);
    expect(app.h.miniApps.candidates.findPassed(id)).toBeDefined();
  });
});
