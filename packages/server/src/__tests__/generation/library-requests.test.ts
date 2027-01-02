import { afterEach, describe, expect, it } from 'vitest';
import { LibraryCheckUnavailableError, LibraryRefusedError, RuntimePrepareFailedError, type ConversationEvent } from '@automate/core';
import type { FakeAgentStep } from '../../agent/testing/fake-agent-provider';
import type { FakePythonRunner } from '../../execution/testing/fake-python-runner';
import { createGenerationHarness, finalizeStep, writeSteps, type GenerationHarness, type HarnessOptions } from '../support/generation-harness';

const harnesses: GenerationHarness[] = [];
afterEach(async () => { await Promise.all(harnesses.splice(0).map((harness) => harness.dispose())); });

const RUN: FakeAgentStep = { call: { tool: 'run_tests', args: {} } };
const ask = (...libraries: string[]): FakeAgentStep => ({ call: { tool: 'request_library', args: { libraries, reason: 'To look up share prices.' } } });
const LIBRARIES = { yfinance: { version: '1.9.0', brings: ['peewee', 'curl-cffi'] }, scipy: {}, 'scikit-learn': {}, ta: {} };

/** A run whose AI takes the given steps, then writes, tests, and finalizes. */
async function harness(steps: readonly FakeAgentStep[], options: HarnessOptions = {}) {
  const h = await createGenerationHarness({ libraries: LIBRARIES, steps: (upload) => [...steps, ...writeSteps(upload!.storedFilename), RUN, finalizeStep(upload!.storedFilename)], ...options });
  harnesses.push(h);
  return h;
}
/** Answer every library question as it comes up, and return the questions. */
function answerWith(h: GenerationHarness, choose: (library: string) => string) {
  const asked: string[][] = [];
  const timer = setInterval(() => {
    const open = h.repos.clarifications.listByExecution(h.execution.id).find(({ status }) => status === 'pending');
    if (!open) return;
    asked.push(open.questions.map(({ promptText }) => promptText));
    h.clarificationService.answer(open.id, open.questions.map(({ id, promptText }) => ({ questionId: id, value: choose(promptText.replace('The AI wants to add ', '')) })));
  }, 2);
  return { asked, stop: () => clearInterval(timer) };
}
const answers = (h: GenerationHarness) => h.provider.sessions[0]!.toolResults.filter(({ tool }) => tool === 'request_library').map(({ output }) => (output as { details: Record<string, unknown> }).details);
const steps = (h: GenerationHarness) => h.transcript().filter((event): event is Extract<ConversationEvent, { type: 'library_step' }> => event.type === 'library_step').map(({ step, libraries, reason }) => ({ step, libraries, reason }));
const finalSet = (h: GenerationHarness) => h.repos.librarySets.getById(h.repos.versions.findFinal(h.execution.id)!.librarySetId!);

describe('request_library', () => {
  it('adds a popular library without a question and tests the code in its environment', async () => {
    const h = await harness([ask('scipy')]);
    await h.run();
    expect(h.repos.clarifications.listByExecution(h.execution.id)).toEqual([]);
    expect(answers(h)[0]).toMatchObject({ outcome: 'added', added: [{ name: 'scipy', version: '1.0.0' }] });
    expect(steps(h).map(({ step }) => step)).toEqual(['adding', 'added']);
    expect(finalSet(h)?.requested).toEqual(['scipy']);
    expect((h.runner as FakePythonRunner).requests[0]!.librarySetId).toBe(finalSet(h)!.id);
    expect(h.repos.allowed.list()).toEqual([]);
  });

  it('asks about another library, installs it after a yes, and remembers the answer', async () => {
    const h = await harness([ask('yfinance')]);
    const person = answerWith(h, () => 'add');
    await h.run(); person.stop();
    expect(person.asked).toEqual([['The AI wants to add yfinance']]);
    expect(h.repos.allowed.find('yfinance')).toMatchObject({ origin: 'github.com/yfinance/yfinance' });
    expect(finalSet(h)?.records).toHaveLength(3);
    expect(h.transcript().filter((event) => event.type === 'state_changed').map((event) => event.type === 'state_changed' && event.to)).toEqual(expect.arrayContaining(['waiting', 'generating']));
  });

  it('asks nothing when the library was allowed before, and checks it again', async () => {
    const h = await harness([ask('yfinance')]);
    h.repos.allowed.allow('yfinance', 'github.com/yfinance/yfinance');
    await h.run();
    expect(h.libraries.checked).toEqual([['yfinance']]);
    expect(h.repos.clarifications.listByExecution(h.execution.id)).toEqual([]);
    expect(h.libraries.installed).toEqual([['yfinance']]);
  });

  it('asks again when an allowed library now comes from somewhere else', async () => {
    const h = await harness([ask('yfinance')]);
    h.repos.allowed.allow('yfinance', 'github.com/someone-else/yfinance');
    const person = answerWith(h, () => 'add');
    await h.run(); person.stop();
    expect(person.asked).toHaveLength(1);
    expect(h.repos.clarifications.listByExecution(h.execution.id)[0]!.questions[0]!.findingKey).toMatch(/^library:\d+:moved:yfinance$/);
    expect(h.repos.allowed.find('yfinance')?.origin).toBe('github.com/yfinance/yfinance');
  });

  it('asks only about the one of three that is neither popular nor allowed', async () => {
    const h = await harness([ask('scipy', 'yfinance', 'ta')]);
    h.repos.allowed.allow('yfinance', 'github.com/yfinance/yfinance');
    const person = answerWith(h, () => 'add');
    await h.run(); person.stop();
    expect(person.asked).toEqual([['The AI wants to add ta']]);
    expect(finalSet(h)?.requested).toEqual(['scipy', 'ta', 'yfinance']);
  });

  it('asks about a popular name with one letter changed', async () => {
    const h = await harness([ask('seabron')], { libraries: { seabron: {} } });
    const person = answerWith(h, () => 'skip');
    await h.run(); person.stop();
    expect(person.asked).toEqual([['The AI wants to add seabron']]);
  });

  it('installs nothing after a no, and does not ask about it twice', async () => {
    const h = await harness([ask('yfinance'), ask('yfinance')]);
    const person = answerWith(h, () => 'skip');
    await h.run(); person.stop();
    expect(person.asked).toHaveLength(1);
    expect(h.libraries.installed).toEqual([]);
    expect(h.repos.allowed.list()).toEqual([]);
    expect(answers(h).map(({ outcome }) => outcome)).toEqual(['declined', 'declined']);
    expect(h.repos.versions.findFinal(h.execution.id)?.librarySetId).toBeNull();
  });

  it('adds the rest when the person says no to one of them, checking the smaller set again', async () => {
    const h = await harness([ask('scipy', 'yfinance', 'ta')]);
    const person = answerWith(h, (name) => (name === 'ta' ? 'skip' : 'add'));
    await h.run(); person.stop();
    expect(h.libraries.checked).toEqual([['scipy', 'ta', 'yfinance'], ['scipy', 'yfinance']]);
    expect(answers(h)[0]).toMatchObject({ outcome: 'added', declined: ['ta'] });
    expect(finalSet(h)?.requested).toEqual(['scipy', 'yfinance']);
  });

  it('adds up two requests in one run', async () => {
    const h = await harness([ask('scipy'), ask('scikit-learn')]);
    await h.run();
    expect(h.libraries.checked).toEqual([['scipy'], ['scikit-learn', 'scipy']]);
    expect(finalSet(h)?.requested).toEqual(['scikit-learn', 'scipy']);
  });

  it('keeps the libraries for a later attempt', async () => {
    const h = await harness([], { steps: (upload) => [ask('scipy'), ...writeSteps(upload!.storedFilename), RUN, ...writeSteps(upload!.storedFilename), RUN, finalizeStep(upload!.storedFilename)], pythonRuns: [{ result: { outcome: 'failed', exitCode: 1, stdout: '1 failed in 0.1s' } }, {}] });
    await h.run();
    const sets = (h.runner as FakePythonRunner).requests.map(({ librarySetId }) => librarySetId);
    expect(sets).toHaveLength(2);
    expect(new Set(sets)).toEqual(new Set([finalSet(h)!.id]));
  });

  it('says a library that comes with Auto-Mate is already there', async () => {
    const h = await harness([ask('requests')]);
    await h.run();
    expect(answers(h)[0]).toMatchObject({ outcome: 'included' });
    expect(steps(h)).toEqual([]);
  });

  it("does not use up the AI's questions", async () => {
    const h = await harness([ask('yfinance')]);
    const person = answerWith(h, () => 'add');
    await h.run(); person.stop();
    expect(h.repos.clarifications.countAgentQuestions(h.execution.id)).toBe(0);
    expect(h.repos.clarifications.priorAgentAnswersForTask(h.task.id, h.execution.id + 1)).toEqual([]);
  });

  it.each([
    ['refused', { docopt: { refuse: new LibraryRefusedError('not_ready_built', 'docopt') } }, 'refused', /no ready-built version/],
    ['unavailable', { docopt: { refuse: new LibraryCheckUnavailableError('OSV', new Error('SECRET-BODY')) } }, 'failed', /could not reach OSV/],
    ['unavailable', { docopt: { refuse: new Error('uv said SECRET-BODY') } }, 'failed', /could not be installed/],
  ] as const)('answers %s without a question when a check stops it', async (outcome, libraries, step, reason) => {
    const h = await harness([ask('docopt')], { libraries });
    await h.run();
    expect(h.repos.clarifications.listByExecution(h.execution.id)).toEqual([]);
    expect(answers(h)[0]).toMatchObject({ outcome, message: expect.stringMatching(reason) });
    expect(steps(h)).toEqual([{ step, libraries: ['docopt'], reason: expect.stringMatching(reason) }]);
    expect(JSON.stringify([answers(h), h.transcript()])).not.toContain('SECRET-BODY');
  });

  it('goes on without a library whose installation fails after a yes', async () => {
    const h = await harness([ask('yfinance')], { libraries: { yfinance: { failInstall: new RuntimePrepareFailedError('SECRET-PATH') } } });
    const person = answerWith(h, () => 'add');
    await h.run(); person.stop();
    expect(answers(h)[0]).toMatchObject({ outcome: 'unavailable' });
    expect(steps(h).map(({ step }) => step)).toEqual(['adding', 'failed']);
    expect(JSON.stringify(h.transcript())).not.toContain('SECRET-PATH');
    expect(h.repos.versions.findFinal(h.execution.id)?.librarySetId).toBeNull();
  });

  it('stops with the run while installing, and uses no half-added library', async () => {
    const h = await harness([ask('scipy')]);
    h.libraries.duringInstall = (signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(new Error('stopped'))); void h.registry.abort(h.execution.id); });
    await h.run();
    expect(h.repos.executions.getById(h.execution.id)?.status).toBe('aborted');
    expect(h.libraries.installed).toEqual([]);
    expect(h.repos.versions.librarySetOf(h.execution.id)).toBeNull();
  });

  it('ends a waiting question like any other when the run is stopped', async () => {
    const h = await harness([ask('yfinance')]);
    const ended = h.run();
    await expect.poll(() => h.repos.executions.getById(h.execution.id)?.status).toBe('waiting');
    await h.registry.abort(h.execution.id);
    await ended;
    expect(h.repos.clarifications.listByExecution(h.execution.id)[0]?.status).toBe('cancelled');
    expect(h.libraries.installed).toEqual([]);
  });

  it('takes only the two offered answers', async () => {
    const h = await harness([ask('yfinance')]);
    const ended = h.run();
    await expect.poll(() => h.repos.executions.getById(h.execution.id)?.status).toBe('waiting');
    const open = h.repos.clarifications.listByExecution(h.execution.id)[0]!;
    const answer = (value: string) => h.clarificationService.answer(open.id, [{ questionId: open.questions[0]!.id, value }]);
    expect(() => answer('yes, sure')).toThrow('Choose whether to add this library.');
    answer('skip');
    await ended;
    expect(answers(h)[0]).toMatchObject({ outcome: 'declined' });
  });

  it('shows the checks beside the question over HTTP, and lists and forgets what was allowed', async () => {
    const h = await harness([ask('yfinance')]);
    const { base } = await h.serve();
    const ended = h.run();
    await expect.poll(() => h.repos.executions.getById(h.execution.id)?.status).toBe('waiting');
    const body = await (await fetch(`${base}/api/executions/${h.execution.id}/clarifications`)).json() as { clarifications: { id: number; questions: { id: number; rationale: string; library: unknown }[] }[] };
    const [question] = body.clarifications[0]!.questions;
    expect(question).toMatchObject({ rationale: 'To look up share prices.', library: { name: 'yfinance', version: '1.9.0', moved: false, others: 2, checks: [{ check: 'known_problems' }, { check: 'origin' }, { check: 'age' }, { check: 'safe_to_install' }] } });
    await fetch(`${base}/api/clarifications/${body.clarifications[0]!.id}/answers`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ answers: [{ questionId: question!.id, value: 'add' }] }) });
    await ended;
    expect(await (await fetch(`${base}/api/libraries`)).json()).toMatchObject({ libraries: [{ name: 'yfinance', origin: 'github.com/yfinance/yfinance' }] });
    expect((await fetch(`${base}/api/libraries/yfinance`, { method: 'DELETE', headers: { origin: 'https://evil.example' } })).status).toBe(403);
    expect(await (await fetch(`${base}/api/libraries/YFinance`, { method: 'DELETE' })).json()).toEqual({ libraries: [] });
    expect((await fetch(`${base}/api/libraries/${encodeURIComponent('no such!')}`, { method: 'DELETE' })).status).toBe(400);
  });
});
