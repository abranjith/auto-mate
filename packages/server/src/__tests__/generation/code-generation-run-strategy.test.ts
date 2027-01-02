import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { SAFEGUARD_RULES, assemblePromptContext, earlierRulesNote, renderCodeContract, safeguardInstruction } from '@automate/core';
import { SCRIPT_DEPENDENCY_SET } from '../../execution/dependency-policy';
import { GENERATION_SYSTEM_PROMPT } from '../../generation/code-generation-run-strategy';
import { CLARIFICATION_STYLE_RULES } from '@automate/core';
import { blockText } from '../../safeguard/testing/fake-safeguard';
import { createGenerationHarness, writeSteps, type GenerationHarness, type HarnessOptions } from '../support/generation-harness';
import { HIGH_CARDINALITY_SENTINEL, ROW_11_SENTINEL } from '../support/generation-fixtures';

const harnesses: GenerationHarness[] = [];
afterEach(async () => { await Promise.all(harnesses.splice(0).map((harness) => harness.dispose())); });
async function harness(options: HarnessOptions = {}) {
  const created = await createGenerationHarness(options);
  harnesses.push(created);
  return created;
}
const fixturesDir = (h: GenerationHarness) => path.join(h.store.paths.scriptsDir, String(h.execution.id), 'fixtures');
const contractFor = (h: GenerationHarness) => renderCodeContract({ platform: 'linux', pythonVersion: '3.12.4', dependencies: SCRIPT_DEPENDENCY_SET.map(({ name }) => name), inputFiles: [{ filename: h.upload!.storedFilename, format: 'csv', sheets: [] }], attemptLimit: 3 });

describe('CodeGenerationRunStrategy', () => {
  it('cancels fixture preparation before a provider session is opened', async () => {
    const h = await harness();
    let release!: () => void;
    const pending = new Promise<void>((resolve) => { release = resolve; });
    let preparing!: () => void;
    const started = new Promise<void>((resolve) => { preparing = resolve; });
    vi.spyOn(h.fixtureService, 'materializeFixtures').mockImplementation(async (_id, _inputs, signal) => {
      preparing();
      await pending;
      signal.throwIfAborted();
      return [];
    });
    const settled = h.run();
    await started;
    const abort = h.registry.abort(h.execution.id);
    release();
    expect(await abort).toMatchObject({ status: 'aborted' });
    expect(await settled).toMatchObject({ status: 'aborted' });
    expect(h.provider.opened).toHaveLength(0);
    expect(h.runs.get(h.execution.id)).toBeUndefined();
  });
  it('sends exactly the consent snapshot, the person\'s words, and the contract — reconstructed byte for byte', async () => {
    const h = await harness();
    await h.run();
    const [prompt] = h.provider.sessions[0]!.prompts;
    const expected = assemblePromptContext({ userPrompt: h.task.description, disclosure: { text: h.consent!.payloadSnapshot, consentId: h.consent!.id }, appText: [contractFor(h)] }).text;
    expect(prompt).toBe(expected);
    expect(prompt!.indexOf('[USER REQUEST]')).toBeLessThan(prompt!.indexOf('[APPROVED FILE DESCRIPTION]'));
    expect(prompt!.indexOf('[APPROVED FILE DESCRIPTION]')).toBeLessThan(prompt!.indexOf('CODE CONTRACT'));
    expect(prompt).not.toContain(ROW_11_SENTINEL);
    expect(prompt).not.toContain(HIGH_CARDINALITY_SENTINEL);
    expect(prompt!.replace(/\d+-sales\.csv/g, '<stored>.csv')).toMatchSnapshot();
  });

  it('records exactly one context transmission, before the provider opens', async () => {
    const h = await harness();
    await h.run();
    expect(h.repos.transmissions.listByExecution(h.execution.id).map(({ kind }) => kind)).toEqual(['context']);
  });

  it('registers exactly six tools and names them in the system prompt', async () => {
    const h = await harness();
    await h.run();
    const opened = h.provider.opened[0]!;
    expect(opened.customTools!.map(({ name }) => name)).toEqual(['request_clarification', 'write_script', 'write_test', 'run_tests', 'finalize_script', 'request_library']);
    expect(opened.systemPrompt).toBe(GENERATION_SYSTEM_PROMPT);
    expect(opened.systemPrompt).toContain(CLARIFICATION_STYLE_RULES);
    for (const name of ['write_script', 'write_test', 'run_tests', 'finalize_script', 'request_clarification', 'request_library']) expect(opened.systemPrompt).toContain(name);
  });

  it('writes one fixture per attached upload, named like the upload', async () => {
    const h = await harness();
    await h.run();
    expect(existsSync(path.join(fixturesDir(h), h.upload!.storedFilename))).toBe(true);
    expect(h.repos.fixtures.listByExecution(h.execution.id)).toHaveLength(1);
  });

  it('stops with DISCLOSURE_CONSENT_REQUIRED when consent was revoked: the provider is never opened and no fixture is written', async () => {
    const h = await harness();
    h.repos.consents.revoke(h.consent!.id);
    const row = await h.run();
    expect(row).toMatchObject({ status: 'failed', errorCode: 'DISCLOSURE_CONSENT_REQUIRED' });
    expect(h.provider.opened).toHaveLength(0);
    expect(existsSync(fixturesDir(h))).toBe(false);
    expect(h.repos.fixtures.listByExecution(h.execution.id)).toEqual([]);
    expect(h.repos.transmissions.listByExecution(h.execution.id)).toEqual([]);
  });

  it('stops with DISCLOSURE_CONSENT_STALE when the model changed: the provider is never opened and no fixture is written', async () => {
    const h = await harness();
    h.model.value = 'another-model';
    const row = await h.run();
    expect(row).toMatchObject({ status: 'failed', errorCode: 'DISCLOSURE_CONSENT_STALE' });
    expect(h.provider.opened).toHaveLength(0);
    expect(existsSync(fixturesDir(h))).toBe(false);
  });

  it('adds a retry\'s guidance to the person\'s words in the same prompt, and changes nothing when there is none', async () => {
    const h = await harness();
    h.repos.executions.markSettled(h.execution.id, { status: 'failed' });
    const retry = h.repos.executions.createRetry(h.execution.id, 'Group by month, not by day.');
    await h.run(retry);
    const [prompt] = h.provider.sessions[0]!.prompts;
    const userSection = prompt!.split('\n\n[APPROVED FILE DESCRIPTION]')[0];
    expect(userSection).toBe(`[USER REQUEST]\n${h.task.description}\n\nGroup by month, not by day.`);
    expect(prompt).toContain('added guidance');
    for (const rule of SAFEGUARD_RULES) expect(prompt, rule).toContain(safeguardInstruction(rule));
    const plain = await harness();
    await plain.run();
    expect(plain.provider.sessions[0]!.prompts[0]).not.toContain('guidance');
  });
});

describe('a retry after code that broke the rules', () => {
  const SECRET = 'import subprocess  # SECRET-CODE';
  it('is told the broken rules in the application\'s words, and nothing of the code', async () => {
    const h = await harness({ safeguard: blockText('SECRET-CODE'), steps: (upload) => [...writeSteps(upload!.storedFilename, `${SECRET}\n`), { call: { tool: 'run_tests', args: {} } }] });
    const first = await h.run();
    expect(first.status).toBe('failed');
    await h.run(h.repos.executions.createRetry(h.execution.id, ''));
    const prompt = h.provider.sessions.at(-1)!.prompts[0]!;
    expect(h.provider.sessions).toHaveLength(2);
    expect(prompt).toContain(earlierRulesNote(['other_program'])!);
    expect(prompt).not.toMatch(/SECRET-CODE|main\.py, line/);
    expect(h.provider.sessions[0]!.prompts[0]).not.toContain('refused the code of an earlier attempt');
  });

  it('is told nothing when the earlier run broke no rule', async () => {
    const h = await harness({ steps: () => [] });
    await h.run();
    await h.run(h.repos.executions.createRetry(h.execution.id, ''));
    expect(h.provider.sessions.at(-1)!.prompts[0]).not.toContain('refused the code of an earlier attempt');
  });
});
