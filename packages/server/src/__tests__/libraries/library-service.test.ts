import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LibrarySetRepository } from '../../db/repositories/library-set-repository';
import { RuntimeEnvironmentRepository } from '../../db/repositories/runtime-environment-repository';
import { lastUsedAt } from '../../execution/library-folder';
import { ProcessRunner } from '../../execution/process-runner';
import { RuntimeProvisioner } from '../../execution/runtime-provisioner';
import { UvPythonRunner } from '../../execution/uv-python-runner';
import { LibraryService, OsvClient, PypiClient } from '../../libraries/index';
import { sitePackages } from '../../libraries/startup-code';
import { fakeSpawn, type FakeBehavior } from '../execution/fake-spawn';
import { createTempStore, type TempStore } from '../support/ingestion-fixtures';
import { LIBRARY_NOW, fakeServices, lockText, type LockEntry, type ServiceReplies } from '../support/library-fixtures';
import { INSPECT_OUTPUT } from '../support/locked-uv-runner';

const stores: TempStore[] = [];
afterEach(() => stores.splice(0).forEach((store) => store.dispose()));
const signal = new AbortController().signal;
const YFINANCE: LockEntry[] = [{ name: 'pandas', version: '3.0.6' }, { name: 'peewee', version: '4.0.0' }, { name: 'yfinance', version: '1.9.0', uploadedAt: '2026-12-17T00:00:00Z' }];
const REPLIES: ServiceReplies = { firstReleased: { yfinance: '2017-05-21T00:00:00Z', scipy: '2005-01-01T00:00:00Z' }, builtFrom: { yfinance: { kind: 'GitHub', repository: 'ranaroussi/yfinance' } } };

interface Options { readonly lock?: readonly LockEntry[]; readonly replies?: ServiceReplies; readonly uv?: (args: readonly string[]) => FakeBehavior | undefined; /** Files the installation puts among the libraries. */ readonly files?: Readonly<Record<string, string>> }
const argument = (args: readonly string[], name: string) => args[args.indexOf(name) + 1]!;

/** The service over the real provisioner and repositories, with pretend uv, PyPI, and OSV. */
function setup({ lock = YFINANCE, replies = REPLIES, uv, files = {} }: Options = {}) {
  const store = createTempStore('automate-libraries-');
  stores.push(store);
  const written: Record<string, string> = {};
  const fake = fakeSpawn((_, args) => {
    if (args[0] === '--version') return { stdout: 'uv 0.11.32\n' };
    const project = argument(args, '--project');
    if (args[0] === 'lock') {
      for (const name of readdirSync(project)) written[name] = readFileSync(path.join(project, name), 'utf8');
      writeFileSync(path.join(project, 'uv.lock'), lockText(lock));
    }
    if (args[0] === 'sync') for (const [name, text] of Object.entries({ '_virtualenv.pth': 'import _virtualenv', ...files })) {
      mkdirSync(sitePackages(project, 'win32'), { recursive: true });
      writeFileSync(path.join(sitePackages(project, 'win32'), name), text);
    }
    return uv?.(args) ?? (args.includes('-c') ? { stdout: INSPECT_OUTPUT } : { exitCode: 0 });
  });
  const processes = new ProcessRunner({ spawn: fake.spawn, platform: 'win32' });
  const sets = new LibrarySetRepository(store.connection);
  const environments = new RuntimeEnvironmentRepository(store.connection);
  const provisioner = new RuntimeProvisioner({ scriptEnvDir: store.paths.envDir, verifyEnvDir: store.paths.verifyEnvDir, environments, libraries: { envsDir: store.paths.envsDir, sets }, processes, platform: 'win32', arch: 'x64' });
  const services = fakeServices(replies);
  const logger = { info: vi.fn(), warn: vi.fn() };
  const service = new LibraryService({ envsDir: store.paths.envsDir, sets, provisioner, pypi: new PypiClient({ fetch: services.fetch }), osv: new OsvClient({ fetch: services.fetch }), processes, platform: 'win32', arch: 'x64', now: () => LIBRARY_NOW, logger });
  const commands = (name: string) => fake.calls.filter(({ args }) => args[0] === name);
  const folders = () => readdirSync(store.paths.envsDir);
  return { store, fake, written, sets, environments, provisioner, services, service, logger, commands, folders, processes };
}

describe('LibraryService.check', () => {
  it('chooses versions in a folder of its own and records what it found', async () => {
    const { service, commands, written, folders, services, environments } = setup();
    const { plan, included } = await service.check(['YFinance'], signal);
    expect(included).toEqual([]);
    expect(plan).toMatchObject({ requested: ['yfinance'], digest: expect.stringMatching(/^[0-9a-f]{64}$/) as string });
    expect(plan!.records).toEqual([
      { name: 'peewee', version: '4.0.0', requested: false, releasedAt: '2026-12-01T00:00:00Z', origin: null, firstReleasedAt: null, problems: [] },
      { name: 'yfinance', version: '1.9.0', requested: true, releasedAt: '2026-12-17T00:00:00Z', origin: 'github.com/ranaroussi/yfinance', firstReleasedAt: '2017-05-21T00:00:00.000Z', problems: [] },
    ]);
    const [call] = commands('lock');
    const dir = argument(call!.args, '--project');
    expect(call!.args).toEqual(['lock', '--config-file', path.join(dir, 'uv.toml'), '--no-build', '--project', dir]);
    expect(written['uv.toml']).toContain('exclude-newer = "2026-12-25T12:00:00Z"');
    expect(written['pyproject.toml']).toBe(plan!.pyproject);
    expect(folders()).toEqual([]);
    expect(commands('sync')).toEqual([]);
    expect(environments.getLatest('script')).toBeUndefined();
    expect(services.calls.map(({ url }) => url).filter((url) => url.includes('peewee'))).toEqual([]);
  });

  it('asks for the same thing whatever the order, capitals, or day', async () => {
    const lock = [...YFINANCE, { name: 'scipy', version: '1.18.0' }];
    const first = (await setup({ lock }).service.check(['yfinance', 'SciPy', 'scipy'], signal)).plan!;
    const second = (await setup({ lock }).service.check(['scipy', 'yfinance'], signal)).plan!;
    expect(first.requested).toEqual(['scipy', 'yfinance']);
    expect(second.digest).toBe(first.digest);
  });

  it('does nothing for a library that is already there, also under another spelling', async () => {
    const { service, fake, services } = setup();
    expect(await service.check(['Pandas', 'python_dateutil', 'numpy'], signal)).toEqual({ included: ['numpy', 'pandas', 'python-dateutil'], plan: null });
    expect([fake.calls, services.calls]).toEqual([[], []]);
  });

  it('keeps an ordinary problem as a note', async () => {
    const replies = { ...REPLIES, reports: { peewee: ['GHSA-1'] }, details: { 'GHSA-1': { id: 'GHSA-1', database_specific: { severity: 'CRITICAL' } } } };
    const { plan } = await setup({ replies }).service.check(['yfinance'], signal);
    expect(plan!.records[0]!.problems).toEqual([{ id: 'GHSA-1', severity: 'critical', malicious: false, fixed: false }]);
  });

  const malicious = (name: string): ServiceReplies => ({ ...REPLIES, reports: { [name]: ['MAL-1'] }, details: { 'MAL-1': { id: 'MAL-1' } } });
  const without = (name: string, over: Partial<LockEntry>) => YFINANCE.map((entry) => entry.name === name ? { ...entry, ...over } : entry);
  it.each<[string, Options, string, string]>([
    ['malicious itself', { replies: malicious('yfinance') }, 'malicious', 'yfinance'],
    ['malicious through another', { replies: malicious('peewee') }, 'malicious', 'peewee'],
    ['unknown to PyPI', { replies: {} }, 'unknown', 'yfinance'],
    ['without a ready-built file', { lock: without('yfinance', { uploadedAt: null }) }, 'not_ready_built', 'yfinance'],
    ['needing something without one', { lock: without('peewee', { uploadedAt: null }) }, 'not_ready_built', 'peewee'],
    ['from somewhere else', { lock: without('peewee', { source: '{ git = "https://example.com/x" }' }) }, 'not_ready_built', 'peewee'],
    ['a second too new', { lock: without('yfinance', { uploadedAt: '2026-12-25T12:00:01Z' }) }, 'too_new', 'yfinance'],
    ['moving an included version', { lock: without('pandas', { version: '2.0.0' }) }, 'conflict', 'yfinance'],
    ['missing from the lock', { lock: YFINANCE.slice(0, 2) }, 'conflict', 'yfinance'],
    ['impossible to combine', { uv: (args) => args[0] === 'lock' ? { exitCode: 1, stderr: 'No solution found: yfinance SECRET-TEXT' } : undefined }, 'conflict', 'yfinance'],
  ])('refuses a library that is %s', async (_name, options, refusal, library) => {
    const { service, folders, sets, logger } = setup(options);
    const error = await service.check(['yfinance'], signal).catch((cause: unknown) => cause);
    expect(error).toMatchObject({ code: 'LIBRARY_REFUSED', refusal, library });
    expect((error as Error).message).not.toContain('SECRET');
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('SECRET');
    expect(folders()).toEqual([]);
    expect(sets.getById(1)).toBeUndefined();
  });

  it('accepts a version that is exactly seven days old', async () => {
    const { plan } = await setup({ lock: without('yfinance', { uploadedAt: '2026-12-25T12:00:00Z' }) }).service.check(['yfinance'], signal);
    expect(plan!.records[1]!.releasedAt).toBe('2026-12-25T12:00:00Z');
  });

  it('refuses text that is not a library name before it starts or sends anything', async () => {
    const { service, fake, services } = setup();
    await expect(service.check(['yfinance', '--index-url=https://evil'], signal)).rejects.toMatchObject({ refusal: 'bad_name' });
    expect([fake.calls, services.calls]).toEqual([[], []]);
  });

  it.each<[string, Options, string]>([
    ['PyPI is down', { replies: { ...REPLIES, broken: { '/pypi/': () => new Response('', { status: 500 }) } } }, 'PyPI'],
    ['the origin cannot be read', { replies: { ...REPLIES, broken: { '/integrity/': () => new Response('<html>') } } }, 'PyPI'],
    ['OSV is down', { replies: { ...REPLIES, broken: { 'osv.dev': () => Promise.reject(new Error('down')) } } }, 'OSV'],
    ['uv cannot reach PyPI', { uv: (args) => args[0] === 'lock' ? { exitCode: 2, stderr: 'error sending request for url' } : undefined }, 'PyPI'],
  ])('adds nothing when %s', async (_name, options, service) => {
    const made = setup(options);
    await expect(made.service.check(['yfinance'], signal)).rejects.toMatchObject({ code: 'LIBRARY_CHECK_UNAVAILABLE', service });
    expect(made.folders()).toEqual([]);
  });

  it('says how to get uv when it is missing', async () => {
    const { service } = setup({ uv: (args) => args[0] === 'lock' ? { error: new Error('ENOENT') } : undefined });
    await expect(service.check(['yfinance'], signal)).rejects.toMatchObject({ code: 'PYTHON_RUNTIME_UNAVAILABLE' });
  });

  it.each(['the person', 'another check'])('stops uv and cleans up when %s ends it', async (who) => {
    const person = new AbortController();
    const replies = who === 'the person' ? REPLIES : {};
    const { service, commands, fake, folders } = setup({ replies, uv: (args) => args[0] === 'lock' ? { hang: true } : undefined });
    const checking = service.check(['yfinance'], person.signal).catch((cause: unknown) => cause);
    if (who === 'the person') { await vi.waitFor(() => expect(commands('lock')).toHaveLength(1)); person.abort(); }
    expect(await checking).toMatchObject(who === 'the person' ? { name: 'AbortError' } : { refusal: 'unknown' });
    expect(fake.live()).toEqual([]);
    expect(folders()).toEqual([]);
  });
});

describe('LibraryService.install', () => {
  it('builds a set once, beside the included environment, and runs scripts in it', async () => {
    const made = setup();
    const { service, commands, environments, provisioner, store, processes } = made;
    await provisioner.ensureRuntime('script', signal);
    const plan = (await service.check(['yfinance'], signal)).plan!;
    const set = await service.install(plan, signal);
    const folder = path.join(store.paths.envsDir, plan.digest.slice(0, 16));
    expect(commands('sync').slice(1).map(({ args }) => args)).toEqual([['sync', '--frozen', '--no-config', '--no-build', '--project', folder], ['sync', '--frozen', '--no-config', '--no-build', '--compile-bytecode', '--project', folder]]);
    expect(readFileSync(path.join(folder, 'uv.lock'), 'utf8')).toBe(plan.lockText);
    expect(existsSync(path.join(folder, 'support', 'automate_map.py'))).toBe(true);
    expect(environments.getReady('script', set.id)).toMatchObject({ librarySetId: set.id, status: 'ready' });
    expect(environments.getReady('script')!.librarySetId).toBeNull();

    const again = await service.install((await service.check(['yfinance'], signal)).plan!, signal);
    expect(again).toEqual(set);
    expect(commands('sync')).toHaveLength(3);

    const runner = new UvPythonRunner({ envDir: store.paths.envDir, provisioner, processes, platform: 'win32', baseEnv: {} });
    const run = async (librarySetId?: number) => { await runner.run({ executionId: 1, workingDir: store.root, args: ['main.py'], env: {}, timeoutMs: 1_000, signal, librarySetId }); return made.fake.calls.at(-1)!; };
    const added = await run(set.id);
    expect(argument(added.args, '--project')).toBe(folder);
    expect(added.args).toContain(path.join(folder, 'automate_launch.py'));
    expect(added.options.env!.PYTHONPATH).toBe(path.join(folder, 'support'));
    expect(argument((await run()).args, '--project')).toBe(store.paths.envDir);
  });

  it('builds again after the folder was deleted', async () => {
    const { service, commands, provisioner, store } = setup();
    const set = await service.install((await service.check(['yfinance'], signal)).plan!, signal);
    await provisioner.compiled();
    rmSync(provisioner.scriptDirectory(set.id), { recursive: true });
    expect(provisioner.getReadiness('script', set.id).ready).toBe(false);
    expect(await provisioner.ensureRuntime('script', signal, set.id)).toMatchObject({ prepared: true });
    expect(commands('sync')).toHaveLength(4);
    expect(readdirSync(store.paths.envsDir)).toHaveLength(1);
  });

  it.each<[string, Options, object]>([
    ['it brings start-up code', { files: { 'yf.pth': 'import yf_start', } }, { code: 'LIBRARY_REFUSED', refusal: 'startup_code' }],
    ['PyPI goes away', { uv: (args) => args[0] === 'sync' ? { exitCode: 2, stderr: 'Failed to download `yfinance==1.9.0`' } : undefined }, { code: 'LIBRARY_CHECK_UNAVAILABLE', service: 'PyPI' }],
    ['a file does not match its hash', { uv: (args) => args[0] === 'sync' ? { exitCode: 1, stderr: 'Hash mismatch for `yfinance==1.9.0`' } : undefined }, { code: 'RUNTIME_PREPARE_FAILED' }],
  ])('leaves nothing usable when %s', async (_name, options, error) => {
    const { service, environments, folders, fake } = setup(options);
    const { plan } = await service.check(['yfinance'], signal);
    await expect(service.install(plan!, signal)).rejects.toMatchObject(error);
    expect(environments.getReady('script', 1)).toBeUndefined();
    expect(environments.getLatest('script', 1)).toMatchObject({ status: 'failed' });
    expect(folders()).toEqual([]);
    expect(fake.calls.some(({ args }) => args[0] === 'run' || args.includes('--compile-bytecode'))).toBe(false);
  });

  it('stops and leaves nothing when the person cancels', async () => {
    const person = new AbortController();
    const { service, commands, environments, folders, fake } = setup({ uv: (args) => args[0] === 'sync' ? { hang: true } : undefined });
    const { plan } = await service.check(['yfinance'], person.signal);
    const installing = service.install(plan!, person.signal).catch((cause: unknown) => cause);
    await vi.waitFor(() => expect(commands('sync')).toHaveLength(1));
    person.abort();
    expect(await installing).toMatchObject({ code: 'RUNTIME_PREPARE_FAILED' });
    expect(environments.getLatest('script', 1)).toMatchObject({ status: 'aborted' });
    expect([folders(), fake.live()]).toEqual([[], []]);
  });

  it('does not wait for compiling, and does not mind when it fails', async () => {
    let finish = () => undefined as void;
    const until = new Promise<void>((resolve) => { finish = resolve; });
    const { service, provisioner, environments } = setup({ uv: (args) => args.includes('--compile-bytecode') ? { until, exitCode: 1 } : undefined });
    const set = await service.install((await service.check(['yfinance'], signal)).plan!, signal);
    expect(environments.getReady('script', set.id)?.status).toBe('ready');
    const waiting = vi.fn();
    const compiled = provisioner.compiled().then(waiting);
    await new Promise((resolve) => setImmediate(resolve));
    expect(waiting).not.toHaveBeenCalled();
    finish();
    await compiled;
    expect(provisioner.getReadiness('script', set.id).ready).toBe(true);
  });

  it('refuses a set that is not stored', async () => {
    await expect(setup().provisioner.ensureRuntime('script', signal, 99)).rejects.toMatchObject({ code: 'RUNTIME_PREPARE_FAILED' });
  });
});

describe('building an environment again (TASK-009)', () => {
  const settled = async (options: Options = {}) => {
    const made = setup(options);
    const set = await made.service.install((await made.service.check(['yfinance'], signal)).plan!, signal);
    await made.provisioner.compiled();
    return { ...made, set, dir: made.provisioner.scriptDirectory(set.id) };
  };

  it('builds the same one from the stored lock, and the task stays ready', async () => {
    const { provisioner, environments, set, dir, services, commands } = await settled();
    const before = environments.getReady('script', set.id)!;
    rmSync(dir, { recursive: true, force: true });
    expect(provisioner.getReadiness('script', set.id).ready).toBe(false);
    expect(environments.getReady('script', set.id)!.fingerprint).toBe(before.fingerprint);
    const asked = services.calls.length;
    expect(await provisioner.ensureRuntime('script', signal, set.id)).toMatchObject({ prepared: true, row: { id: before.id, fingerprint: before.fingerprint } });
    await provisioner.compiled();
    expect(readFileSync(path.join(dir, 'uv.lock'), 'utf8')).toBe(set.lockText);
    expect(commands('lock')).toHaveLength(1);
    expect(services.calls).toHaveLength(asked);
  });

  it('keeps what it knew when building it again fails, and names the service', async () => {
    let offline = false;
    const { provisioner, environments, set, dir } = await settled({ uv: (args) => offline && args[0] === 'sync' ? { exitCode: 2, stderr: 'error: Failed to fetch: `https://pypi.org/simple/peewee/`\n  Caused by: dns error' } : undefined });
    const before = environments.getReady('script', set.id)!;
    rmSync(dir, { recursive: true, force: true });
    offline = true;
    await expect(provisioner.ensureRuntime('script', signal, set.id)).rejects.toMatchObject({ code: 'LIBRARY_CHECK_UNAVAILABLE', message: expect.stringContaining('PyPI') as string });
    expect(environments.getReady('script', set.id)).toEqual(before);
    expect(existsSync(dir)).toBe(false);
  });

  it('notes each use, so that it is not removed', async () => {
    const { provisioner, set, dir } = await settled();
    const old = new Date('2026-01-01T00:00:00Z');
    utimesSync(path.join(dir, 'pyproject.toml'), old, old);
    expect(lastUsedAt(dir)).toBe(old.getTime());
    expect((await provisioner.ensureRuntime('script', signal, set.id)).prepared).toBe(false);
    expect(Date.now() - lastUsedAt(dir)).toBeLessThan(60_000);
  });
});
