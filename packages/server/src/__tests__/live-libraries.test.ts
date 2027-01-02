// Opt-in: adds a real library with real uv, PyPI, and OSV. It needs the internet.
// Run with AUTOMATE_LIVE_PYTHON=1.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LibrarySetRepository } from '../db/repositories/library-set-repository';
import { RuntimeEnvironmentRepository } from '../db/repositories/runtime-environment-repository';
import { ProcessRunner, RuntimeProvisioner, UvPythonRunner } from '../execution/index';
import { FakePythonRunner } from '../execution/testing/fake-python-runner';
import { LibraryService, OsvClient, PypiClient, prepareSavedLibraries } from '../libraries/index';
import { createTempStore, type TempStore } from './support/ingestion-fixtures';
import { reuseServices, stageSimilar } from './support/reuse-harness';
import { finalizedSteps } from './support/verification-fixtures';
import { createVerificationHarness } from './support/verification-harness';

const live = process.env.AUTOMATE_LIVE_PYTHON === '1';
const signal = new AbortController().signal;

describe.runIf(live)('adding real libraries', () => {
  let store: TempStore;
  let libraries: LibraryService;
  let runner: UvPythonRunner;
  let provisioner: RuntimeProvisioner;
  beforeAll(() => {
    store = createTempStore('automate-live-libraries-');
    const processes = new ProcessRunner();
    const sets = new LibrarySetRepository(store.connection);
    provisioner = new RuntimeProvisioner({ scriptEnvDir: store.paths.envDir, verifyEnvDir: store.paths.verifyEnvDir, environments: new RuntimeEnvironmentRepository(store.connection), libraries: { envsDir: store.paths.envsDir, sets }, processes });
    libraries = new LibraryService({ envsDir: store.paths.envsDir, sets, provisioner, pypi: new PypiClient(), osv: new OsvClient(), processes, logger: { info: () => undefined, warn: () => undefined } });
    runner = new UvPythonRunner({ envDir: store.paths.envDir, provisioner, processes });
  });
  afterAll(async () => { await provisioner.compiled(); store.dispose(); });

  it('checks and installs one, runs a script that imports it, and reuses it', async () => {
    const started = performance.now();
    const { plan } = await libraries.check(['yfinance'], signal);
    const checked = performance.now();
    expect(plan!.records.find(({ name }) => name === 'yfinance')).toMatchObject({ requested: true, firstReleasedAt: expect.stringMatching(/^20(?:17|18|19)/) as string });
    const set = await libraries.install(plan!, signal);
    const installed = performance.now();
    const project = path.join(store.root, 'script');
    mkdirSync(path.join(project, 'out'), { recursive: true });
    writeFileSync(path.join(project, 'main.py'), 'import pandas\nimport yfinance\nprint(yfinance.__version__)\n');
    const run = await runner.run({ executionId: 1, workingDir: project, args: ['main.py'], env: { AUTOMATE_OUTPUT_DIR: path.join(project, 'out') }, timeoutMs: 100_000, signal, librarySetId: set.id });
    expect(run).toMatchObject({ outcome: 'passed', stdout: expect.stringContaining(plan!.records.find(({ name }) => name === 'yfinance')!.version) as string });
    const ran = performance.now();
    await provisioner.compiled();
    const compiled = performance.now();
    await runner.run({ executionId: 1, workingDir: project, args: ['main.py'], env: { AUTOMATE_OUTPUT_DIR: path.join(project, 'out') }, timeoutMs: 100_000, signal, librarySetId: set.id });
    const ranAgain = performance.now();
    const again = (await libraries.check(['YFinance'], signal)).plan!;
    expect((await libraries.install(again, signal)).id).toBe(set.id);
    expect(readdirSync(store.paths.envsDir)).toHaveLength(1);
    console.info(JSON.stringify({ checkMs: Math.round(checked - started), installMs: Math.round(installed - checked), firstRunMs: Math.round(ran - installed), compiledLaterMs: Math.round(compiled - ran), nextRunMs: Math.round(ranAgain - compiled), againMs: Math.round(performance.now() - ranAgain), libraries: plan!.records.length, problems: plan!.records.flatMap(({ problems }) => problems).length }));
  }, 180_000);

  it.each([
    ['zzqq-not-a-library-77', 'unknown'],
    ['docopt', 'not_ready_built'],
    ['kangpy', 'unknown'],
    ['pandas-profiling', 'conflict'],
  ])('refuses %s', async (name, refusal) => {
    await expect(libraries.check([name], signal)).rejects.toMatchObject({ refusal });
    expect(readdirSync(store.paths.envsDir).filter((entry) => entry.startsWith('check-'))).toEqual([]);
  }, 60_000);

  it('knows a published malicious report and a fixed problem', async () => {
    const found = await new OsvClient().problems([{ name: 'kangpy', version: '1.0' }, { name: 'jinja2', version: '3.1.0' }, { name: 'six', version: '1.17.0' }], signal);
    expect(found.get('kangpy')).toMatchObject([{ malicious: true }]);
    expect(found.get('jinja2')!.length).toBeGreaterThan(1);
    expect(found.get('jinja2')!.every(({ malicious, fixed }) => !malicious && fixed)).toBe(true);
    expect(found.get('six')).toEqual([]);
  }, 60_000);

  it('reads where a library was built', async () => {
    const { plan } = await libraries.check(['scikit-learn'], signal);
    expect(plan!.records.find(({ name }) => name === 'scikit-learn')!.origin).toMatch(/^github\.com\/scikit-learn\//);
    expect(existsSync(path.join(store.paths.envsDir, plan!.digest.slice(0, 16)))).toBe(false);
  }, 60_000);
});

const PRICES = [
  'SOURCE = "INPUT"', 'import json, os', 'from pathlib import Path', 'import yfinance', '', 'def main():',
  '    out = Path(os.environ["AUTOMATE_OUTPUT_DIR"])',
  '    (out / "totals.csv").write_text("library\\n" + yfinance.__version__ + "\\n")',
  '    json.dump({"artifacts": [{"filename": "totals.csv", "type": "csv", "title": "Totals", "description": ""}]}, open(out / "manifest.json", "w"))',
  '', 'if __name__ == "__main__":', '    main()', '',
].join('\n');

/**
 * A saved task that really uses an added library. Scripted are the AI, the
 * checks, and generation's two test runs; every other Python start is real.
 */
async function savedWithLibrary() {
  const processes = new ProcessRunner();
  let provisioner!: RuntimeProvisioner;
  let runs = 0;
  const proxy = { ensureRuntime: (...args: Parameters<RuntimeProvisioner['ensureRuntime']>) => provisioner.ensureRuntime(...args), getReadiness: (...args: Parameters<RuntimeProvisioner['getReadiness']>) => provisioner.getReadiness(...args), getLauncherDigest: (id?: number | null) => provisioner.getLauncherDigest(id), scriptDirectory: (id: number | null) => provisioner.scriptDirectory(id) };
  const h = await createVerificationHarness({
    script: PRICES, provisioner: proxy, onApproved: () => undefined,
    steps: (upload) => [{ call: { tool: 'request_library', args: { libraries: ['yfinance'], reason: 'Share prices.' } } }, ...finalizedSteps(upload!.storedFilename, undefined, PRICES)],
    runner: (paths, connection) => {
      provisioner = new RuntimeProvisioner({ scriptEnvDir: paths.envDir, verifyEnvDir: paths.verifyEnvDir, environments: new RuntimeEnvironmentRepository(connection), libraries: { envsDir: paths.envsDir, sets: new LibrarySetRepository(connection) }, processes });
      const real = new UvPythonRunner({ envDir: paths.envDir, provisioner, processes });
      const fake = new FakePythonRunner();
      return { probe: () => fake.probe(), ensureEnvironment: (...args) => real.ensureEnvironment(...args), run: (request) => { runs += 1; return runs < 3 ? fake.run(request) : real.run(request); } };
    },
    libraryService: (sets) => new LibraryService({ envsDir: path.join(path.dirname(provisioner.scriptDirectory(null)), 'envs'), sets, provisioner, pypi: new PypiClient(), osv: new OsvClient(), processes, logger: { info: () => undefined, warn: () => undefined } }),
  });
  // No origin: gaining a build record later must not turn this into a question.
  h.repos.allowed.allow('yfinance', null);
  expect((await h.runToGate()).status).toBe('awaiting_approval');
  await h.approve();
  await h.scriptRun.run(h.execution.id, signal);
  h.review.review(h.execution.id, { verdict: 'accepted' });
  const s = reuseServices(h, { prepareLibraries: prepareSavedLibraries({ sets: h.repos.librarySets, provisioner: proxy, publish: h.publish }) });
  return { h, s, provisioner, template: s.save.save(h.execution.id, { name: 'Prices' }).template };
}

describe.runIf(live)('a saved task with a real added library', () => {
  it('runs after its environment was deleted, without a question, and not once the library is reported', async () => {
    const { h, s, provisioner, template } = await savedWithLibrary();
    try {
      const setId = s.templates.getCurrentRevision(template.id)!.librarySetId!;
      const start = async () => {
        const upload = await stageSimilar(h);
        const checked = s.compatibility.checkStaged(template.id, { uploadIds: [upload.id], timeZone: 'UTC' });
        return s.runs.start(template.id, { uploadIds: [upload.id], compatibilityDigest: checked.digest, asOf: checked.asOf, timeZone: 'UTC' }).execution.id;
      };
      await provisioner.compiled();
      rmSync(provisioner.scriptDirectory(setId), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      expect(provisioner.getReadiness('script', setId).ready).toBe(false);
      const began = performance.now();
      const id = await start();
      await vi.waitFor(() => expect(h.registry.isLive(id)).toBe(false), { timeout: 100_000, interval: 100 });
      console.info(JSON.stringify({ rebuildAndRunMs: Math.round(performance.now() - began) }));
      expect(h.repos.executions.getById(id)).toMatchObject({ status: 'awaiting_review', errorMessage: null });
      expect(h.repos.clarifications.listByExecution(id)).toEqual([]);
      const output = h.repos.artifacts.listByExecution(id).find(({ filename }) => filename === 'totals.csv')!;
      expect(readFileSync(path.join(h.store.paths.root, output.filePath), 'utf8')).toContain(h.repos.librarySets.getById(setId)!.records.find(({ name }) => name === 'yfinance')!.version);

      h.repos.librarySets.saveReports(setId, [{ name: 'yfinance', problems: [{ id: 'MAL-TEST', severity: 'critical', malicious: true, fixed: false }] }], new Date());
      await expect(start()).rejects.toMatchObject({ code: 'LIBRARY_REPORTED' });
    } finally { await provisioner.compiled(); await h.dispose(); }
  }, 180_000);
});
