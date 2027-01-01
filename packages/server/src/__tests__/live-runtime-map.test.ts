// FEAT-122: opt-in proof of the map helper with the pinned Python, pandas, and
// Plotly. Skipped unless AUTOMATE_LIVE_PYTHON=1; the CI workflow
// `.github/workflows/live-python-runtime.yml` runs it on Windows, macOS, and Linux.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { PythonRunResult } from '@automate/core';
import { RuntimeEnvironmentRepository } from '../db/repositories/runtime-environment-repository';
import { RuntimeProvisioner } from '../execution/runtime-provisioner';
import { UvPythonRunner } from '../execution/uv-python-runner';
import { createTempStore, type TempStore } from './support/ingestion-fixtures';

const LIVE = process.env.AUTOMATE_LIVE_PYTHON === '1';
const MINUTES = 60_000;
const HELPER_TESTS = path.join(import.meta.dirname, 'fixtures', 'runtime', 'test_automate_map.py');
const SCRIPT = `import json
import os
from pathlib import Path

import pandas as pd
from automate_map import write_point_map

def main():
    out = Path(os.environ["AUTOMATE_OUTPUT_DIR"])
    frame = pd.DataFrame({"lat": [41.9, 41.8], "lon": [-87.6, -87.7], "severity": [1, 2]})
    result = write_point_map(frame, lat="lat", lon="lon", path=out / "map.html", color="severity")
    print(json.dumps([result.rows, result.drawn]))

if __name__ == "__main__":
    main()
`;
const TEST = `from automate_map import MAX_POINTS
import main

def test_it_draws(capsys):
    main.main()
    assert capsys.readouterr().out.strip() == "[2, 2]" and MAX_POINTS == 8_000
`;

describe.skipIf(!LIVE)('the map helper on real Python', () => {
  let store: TempStore;
  let runner: UvPythonRunner;
  beforeAll(async () => {
    store = createTempStore('automate-live-map-');
    const provisioner = new RuntimeProvisioner({ scriptEnvDir: store.paths.envDir, verifyEnvDir: store.paths.verifyEnvDir, environments: new RuntimeEnvironmentRepository(store.connection) });
    await provisioner.ensureRuntime('script', new AbortController().signal);
    runner = new UvPythonRunner({ envDir: store.paths.envDir, provisioner });
  }, 20 * MINUTES);
  afterAll(() => store?.dispose());

  /** Run Python the way the application does, in a folder of its own. */
  async function run(name: string, args: readonly string[], prepare: (folder: string) => void): Promise<{ result: PythonRunResult; folder: string }> {
    const folder = path.join(store.root, name);
    mkdirSync(folder, { recursive: true });
    prepare(folder);
    return { folder, result: await runner.run({ executionId: 1, workingDir: folder, args, env: { AUTOMATE_OUTPUT_DIR: folder }, timeoutMs: 5 * MINUTES, signal: new AbortController().signal }) };
  }

  it.concurrent('passes its own tests', async () => {
    const { result } = await run('helper', ['-m', 'pytest', '-q', '-p', 'no:cacheprovider', 'test_automate_map.py'], (folder) => copyFileSync(HELPER_TESTS, path.join(folder, 'test_automate_map.py')));
    expect(result.exitCode, result.stdout).toBe(0);
    expect(result.stdout).toMatch(/\d+ passed/);
  }, 6 * MINUTES);

  it.concurrent('can be imported by a script and by its tests after an ordinary preparation', async () => {
    const write = (folder: string) => { writeFileSync(path.join(folder, 'main.py'), SCRIPT); writeFileSync(path.join(folder, 'test_main.py'), TEST); };
    const tested = await run('tested', ['-m', 'pytest', '-q', '-p', 'no:cacheprovider'], write);
    expect(tested.result.exitCode, tested.result.stdout).toBe(0);
    const { folder, result } = await run('script', ['main.py'], write);
    expect(result.exitCode, result.stderr).toBe(0);
    expect(result.stdout.trim()).toBe('[2, 2]');
    expect(existsSync(path.join(folder, 'map.html'))).toBe(true);
    expect(readFileSync(path.join(folder, 'map.html'), 'utf8')).toContain('Plotly.newPlot');
  }, 6 * MINUTES);
});
