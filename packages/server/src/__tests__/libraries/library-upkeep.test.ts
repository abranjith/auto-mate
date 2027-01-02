// FEAT-123 TASK-009: the daily lookup for saved tasks and the removal of unused environments, on a fixed clock.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { existsSync, mkdirSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { LibraryCheckUnavailableError, type LibraryProblem } from '@automate/core';
import { LibrarySetRepository, type LibrarySet } from '../../db/repositories/library-set-repository';
import type { RevisionInput } from '../../db/repositories/template-repository';
import { LibraryUpkeep, type LibraryUpkeepDependencies } from '../../libraries/index';
import { createTempStore, type TempStore } from '../support/ingestion-fixtures';
import { LIBRARY_NOW } from '../support/library-fixtures';
import { acceptedHarness, reuseServices } from '../support/reuse-harness';
import type { VerificationHarness } from '../support/verification-harness';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const MALICIOUS: LibraryProblem = { id: 'MAL-2027-1', severity: 'critical', malicious: true, fixed: false };
const stores: TempStore[] = [];
const harnesses: VerificationHarness[] = [];
afterEach(async () => { stores.splice(0).forEach((store) => store.dispose()); await Promise.all(harnesses.splice(0).map((h) => h.dispose())); });

/** Upkeep over real sets, with a clock to move and answers to give. */
function upkeepOver(sets: LibrarySetRepository, envsDir: string, over: Partial<LibraryUpkeepDependencies> = {}) {
  const clock = { now: LIBRARY_NOW.getTime() };
  const problems = vi.fn(async (_: readonly { name: string }[]) => new Map<string, LibraryProblem[]>([['yfinance', []]]));
  const logger = { info: vi.fn(), warn: vi.fn() };
  const upkeep = new LibraryUpkeep({ envsDir, sets, osv: { problems }, busy: () => false, logger, now: () => new Date(clock.now), ...over });
  return { upkeep, problems, clock, logger };
}

describe('the daily lookup', () => {
  /** Two saved tasks with the same added library. */
  async function savedTasks(count = 2) {
    const h = await acceptedHarness({ libraries: ['yfinance'] });
    harnesses.push(h);
    const s = reuseServices(h);
    const sets = new LibrarySetRepository(h.store.connection);
    const setId = h.repos.versions.findFinal(h.execution.id)!.librarySetId!;
    if (count > 0) s.save.save(h.execution.id, { name: 'Prices' });
    if (count > 1) {
      const row = s.templates.getCurrentRevision(1)!;
      const files = s.templates.listFiles(row.id).map(({ path: name, role, content }) => ({ path: name, role: role as 'script' | 'test' | 'support', content }));
      const input: RevisionInput = { sourceExecutionId: null, contentDigest: row.contentDigest, entrypoint: row.entrypoint, summary: row.summary, declaredInputs: JSON.parse(row.declaredInputs), declaredOutputs: JSON.parse(row.declaredOutputs), inputContract: JSON.parse(row.inputContract), runtimeFingerprint: row.runtimeFingerprint, runtimeDetail: JSON.parse(row.runtimeDetail), readsWallClock: false, librarySetId: setId, files };
      h.store.connection.db.transaction((tx) => s.templates.createWithFirstRevision(tx, { name: 'Copy', description: 'The same prices.' }, input));
    }
    return { h, sets, set: () => sets.getById(setId)!, ...upkeepOver(sets, h.store.paths.envsDir) };
  }

  it('asks once a day about a set that two tasks share, and stores the answer', async () => {
    const { upkeep, problems, clock, set } = await savedTasks();
    problems.mockResolvedValue(new Map([['yfinance', [MALICIOUS]], ['peewee', []]]));
    await upkeep.sweep();
    expect(problems).toHaveBeenCalledTimes(1);
    expect(problems.mock.calls[0]![0]).toMatchObject([{ name: 'yfinance', version: '1.0.0' }]);
    expect(set().lookup).toEqual({ reports: [{ name: 'yfinance', problems: [MALICIOUS] }], at: LIBRARY_NOW });
    clock.now += DAY - HOUR;
    await upkeep.sweep();
    expect(problems).toHaveBeenCalledTimes(1);
    clock.now += HOUR;
    await upkeep.sweep();
    expect(problems).toHaveBeenCalledTimes(2);
  });

  it('asks nothing when no saved task has an added library', async () => {
    const { upkeep, problems } = await savedTasks(0);
    await upkeep.sweep();
    expect(problems).not.toHaveBeenCalled();
  });

  it('keeps the last answer and its date while offline, and tries again an hour later', async () => {
    const { upkeep, problems, clock, set, logger } = await savedTasks(1);
    problems.mockResolvedValueOnce(new Map([['yfinance', [MALICIOUS]]])).mockRejectedValueOnce(new LibraryCheckUnavailableError('OSV'));
    await upkeep.sweep();
    clock.now += DAY;
    await upkeep.sweep();
    expect(set().lookup).toEqual({ reports: [{ name: 'yfinance', problems: [MALICIOUS] }], at: LIBRARY_NOW });
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ code: 'LIBRARY_CHECK_UNAVAILABLE' }), expect.any(String));
    clock.now += HOUR;
    await upkeep.sweep();
    expect(set().lookup).toEqual({ reports: [], at: new Date(LIBRARY_NOW.getTime() + DAY + HOUR) });
  });

  it('goes on to the next set when one fails', async () => {
    const set = (id: number) => ({ id, records: [] }) as unknown as LibrarySet;
    const saveReports = vi.fn();
    const { upkeep, problems } = upkeepOver({ listDueForLookup: () => [set(1), set(2)], saveReports } as unknown as LibrarySetRepository, 'nowhere-at-all');
    problems.mockRejectedValueOnce(new LibraryCheckUnavailableError('OSV')).mockResolvedValueOnce(new Map());
    await upkeep.sweep();
    expect(saveReports.mock.calls.map(([id]) => id as number)).toEqual([2]);
  });

  it('starts by itself, and stops a lookup that is under way', async () => {
    const seen: AbortSignal[] = [];
    const sets = { listDueForLookup: () => [{ id: 1, records: [] }], saveReports: vi.fn() } as unknown as LibrarySetRepository;
    const { upkeep, logger } = upkeepOver(sets, 'nowhere-at-all', { osv: { problems: (_, signal) => new Promise((_resolve, reject) => { seen.push(signal); signal.addEventListener('abort', () => reject(new Error('stopped'))); }) } });
    upkeep.start();
    upkeep.start();
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    upkeep.stop();
    await upkeep.sweep();
    expect(seen[0]!.aborted).toBe(true);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});

describe('removing unused environments', () => {
  const NAME = 'abcdef0123456789';
  function folders(ages: Readonly<Record<string, number>>, over: Partial<LibraryUpkeepDependencies> = {}) {
    const store = createTempStore('automate-upkeep-');
    stores.push(store);
    const { envsDir } = store.paths;
    for (const [name, age] of Object.entries(ages)) {
      const dir = path.join(envsDir, name);
      mkdirSync(path.join(dir, '.venv'), { recursive: true });
      const at = new Date(LIBRARY_NOW.getTime() - age);
      writeFileSync(path.join(dir, 'pyproject.toml'), '');
      utimesSync(path.join(dir, 'pyproject.toml'), at, at);
      utimesSync(dir, at, at);
    }
    return { envsDir, left: () => readdirSync(envsDir).sort(), ...upkeepOver(new LibrarySetRepository(store.connection), envsDir, over) };
  }

  it('removes one after 31 days and keeps one after 29', async () => {
    const { upkeep, left } = folders({ [NAME]: 31 * DAY, '0123456789abcdef': 29 * DAY });
    await upkeep.sweep();
    expect(left()).toEqual(['0123456789abcdef']);
  });

  it('removes nothing while a run is active', async () => {
    const { upkeep, left } = folders({ [NAME]: 99 * DAY }, { busy: () => true });
    await upkeep.sweep();
    expect(left()).toEqual([NAME]);
  });

  it('clears what a cut-off check or removal left, and never touches another folder', async () => {
    const { upkeep, left } = folders({ 'check-old': 2 * HOUR, 'check-new': HOUR / 2, [`old-${NAME}`]: 0, mine: 99 * DAY });
    await upkeep.sweep();
    expect(left()).toEqual(['check-new', 'mine']);
  });

  it('does not mind a folder that is not there', async () => {
    const { upkeep, envsDir, logger } = folders({});
    rmSync(envsDir, { recursive: true, force: true });
    await upkeep.sweep();
    expect(existsSync(envsDir)).toBe(false);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
