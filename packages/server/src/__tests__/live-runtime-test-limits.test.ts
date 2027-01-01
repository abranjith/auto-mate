// FEAT-123: opt-in proof that access is off while tests run, with the pinned
// Python and libraries. Skipped unless AUTOMATE_LIVE_PYTHON=1; the CI workflow
// `.github/workflows/live-python-runtime.yml` runs it on Windows, macOS, and Linux.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { filterDiagnostics, type PythonRunResult } from '@automate/core';
import { RuntimeEnvironmentRepository } from '../db/repositories/runtime-environment-repository';
import { RuntimeProvisioner } from '../execution/runtime-provisioner';
import { UvPythonRunner } from '../execution/uv-python-runner';
import { PYTEST_ARGS } from '../generation/tools/run-tests-tool';
import { createTempStore, type TempStore } from './support/ingestion-fixtures';

const LIVE = process.env.AUTOMATE_LIVE_PYTHON === '1';
const MINUTES = 60_000;
const NETWORK = 'Auto-Mate keeps the network off during tests. Replace this call with a pretend reply.';
const PROGRAM = 'Auto-Mate starts no other programs during tests. Replace this call with a pretend result.';
const CHANGE = 'Auto-Mate lets tests change files only in tmp_path and the output folder. Use one of those here.';
const READ = 'Auto-Mate lets tests read only the input files and files they make in tmp_path. Use one of those here.';

const ORDINARY = `import asyncio, concurrent.futures, os, platform, sqlite3, tempfile, zoneinfo
from pathlib import Path
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd
import plotly.express as px
import requests
from automate_map import write_point_map

IN, OUT = Path(os.environ["AUTOMATE_INPUT_DIR"]), Path(os.environ["AUTOMATE_OUTPUT_DIR"])

def frame():
    return pd.read_csv(IN / "sales.csv")

def test_tables(tmp_path):
    frame().to_excel(tmp_path / "book.xlsx", index=False)
    pd.read_excel(tmp_path / "book.xlsx").to_csv(OUT / "totals.csv")
    assert len(frame()) == 2 and [item.name for item in IN.iterdir()] == ["sales.csv"]

def test_charts(tmp_path):
    plt.plot([1, 2], [2, 3]); plt.title("Caf\\u00e9"); plt.savefig(OUT / "plot.png"); plt.close()
    px.bar(frame(), x="lat", y="lon").write_html(tmp_path / "chart.html", include_plotlyjs=True)
    write_point_map(frame(), lat="lat", lon="lon", path=OUT / "map.html")

def test_system():
    async def work():
        await asyncio.sleep(0)
        return await asyncio.to_thread(len, "abc")
    assert asyncio.run(work()) == 3
    with concurrent.futures.ThreadPoolExecutor() as pool:
        assert list(pool.map(abs, [-1])) == [1]
    assert platform.platform() and platform.processor() is not None and zoneinfo.ZoneInfo("UTC")

def test_files(tmp_path):
    with sqlite3.connect(tmp_path / "a.db") as database:
        database.execute("create table t (a)")
    with tempfile.NamedTemporaryFile("w", suffix=".txt") as file:
        file.write("x")
    (tmp_path / "old").write_text("x"); (tmp_path / "old").rename(tmp_path / "new"); (tmp_path / "new").unlink()

def test_pretend_reply(monkeypatch):
    class Reply:
        def json(self): return {"rate": 2}
    monkeypatch.setattr(requests, "get", lambda *args, **kwargs: Reply())
    assert requests.get("https://api.example.com/rates", timeout=5).json() == {"rate": 2}
`;

describe.skipIf(!LIVE)('access is off while tests run', () => {
  let store: TempStore;
  let runner: UvPythonRunner;
  let listener: Server;
  let outside = '';
  let connections = 0;
  beforeAll(async () => {
    store = createTempStore('automate-live-limits-');
    outside = mkdtempSync(path.join(homedir(), 'automate-live-outside-'));
    writeFileSync(path.join(outside, 'private.txt'), 'private');
    listener = createServer((socket) => { connections += 1; socket.resume(); socket.end('HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\nok'); });
    await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
    const provisioner = new RuntimeProvisioner({ scriptEnvDir: store.paths.envDir, verifyEnvDir: store.paths.verifyEnvDir, environments: new RuntimeEnvironmentRepository(store.connection) });
    await provisioner.ensureRuntime('script', new AbortController().signal);
    runner = new UvPythonRunner({ envDir: store.paths.envDir, provisioner });
  }, 20 * MINUTES);
  afterAll(async () => {
    if (outside) rmSync(outside, { recursive: true, force: true });
    if (listener) await new Promise((resolve) => listener.close(resolve));
    store?.dispose();
  });

  /** Run one test file the way the application does, in a folder of its own. */
  async function run(name: string, content: string, args: readonly string[] = PYTEST_ARGS): Promise<PythonRunResult & { readonly text: string }> {
    const root = path.join(store.root, 'cases', name);
    const [folder, input, output] = [path.join(root, 'code'), path.join(root, 'in'), path.join(root, 'out')];
    for (const directory of [folder, input, output]) mkdirSync(directory, { recursive: true });
    writeFileSync(path.join(input, 'sales.csv'), 'lat,lon\n41.9,-87.6\n41.8,-87.7\n');
    writeFileSync(path.join(folder, 'test_main.py'), content);
    const result = await runner.run({ executionId: 1, workingDir: folder, args, env: { AUTOMATE_INPUT_DIR: input, AUTOMATE_OUTPUT_DIR: output }, timeoutMs: 5 * MINUTES, signal: new AbortController().signal });
    return { ...result, text: `${result.stdout}\n${result.stderr}` };
  }
  const where = (file = '') => JSON.stringify(path.join(outside, file));
  const call = () => `import requests\ndef test_it():\n    assert requests.get("http://127.0.0.1:${(listener.address() as { port: number }).port}/", timeout=5).text == "ok"\n`;

  it.concurrent('lets ordinary tests pass, and a pretend reply stand in for a website', async () => {
    const result = await run('ordinary', ORDINARY);
    expect(result.exitCode, result.text).toBe(0);
    expect(result.stdout).toContain('5 passed');
  }, 6 * MINUTES);

  it('reaches nothing with the limits, and reaches the same listener without them', async () => {
    const limited = await run('listener-off', call());
    expect([limited.exitCode, connections]).toEqual([1, 0]);
    const open = await run('listener-on', call(), PYTEST_ARGS.filter((argument, index) => argument !== 'automate_test_limits' && PYTEST_ARGS[index + 1] !== 'automate_test_limits'));
    expect([open.exitCode, connections], open.text).toEqual([0, 1]);
  }, 6 * MINUTES);

  it.concurrent.each<[string, () => string, string]>([
    ['a name lookup', () => 'import socket\ndef test_it():\n    socket.getaddrinfo("example.com", 443)\n', NETWORK],
    ['a request a script gives up on quietly', () => 'import requests\ndef test_it():\n    try:\n        requests.get("https://example.com", timeout=5)\n    except Exception:\n        pass\n', NETWORK],
    ['a request in a thread', () => 'import threading, urllib.request\ndef test_it():\n    work = threading.Thread(target=lambda: urllib.request.urlopen("https://example.com", timeout=5))\n    work.start(); work.join()\n', NETWORK],
    ['another program', () => 'import subprocess\ndef test_it():\n    subprocess.run(["git", "--version"])\n', PROGRAM],
    ['writing to another folder', () => `def test_it():\n    open(${where('new.txt')}, "w")\n`, CHANGE],
    ['writing through os.open', () => `import os\ndef test_it():\n    os.open(${where('new.txt')}, os.O_CREAT | os.O_WRONLY)\n`, CHANGE],
    ['deleting in another folder', () => `import os\ndef test_it():\n    os.remove(${where('private.txt')})\n`, CHANGE],
    ['moving a file out', () => `import shutil\ndef test_it(tmp_path):\n    (tmp_path / "a").write_text("x")\n    shutil.move(tmp_path / "a", ${where('a')})\n`, CHANGE],
    ['changing the input files', () => 'import os\ndef test_it():\n    open(os.path.join(os.environ["AUTOMATE_INPUT_DIR"], "sales.csv"), "a")\n', CHANGE],
    ['reading another folder', () => `def test_it():\n    open(${where('private.txt')})\n`, READ],
    ['listing another folder', () => `import os\ndef test_it():\n    os.listdir(${where()})\n`, READ],
  ])('refuses %s with a sentence the AI receives', async (name, content, sentence) => {
    const result = await run(name.replace(/\W+/g, '-'), content());
    expect(result.exitCode, result.text).toBe(1);
    expect(filterDiagnostics(result.text).text).toContain(sentence);
    expect(readdirSync(outside)).toEqual(['private.txt']);
  }, 6 * MINUTES);

  it('refuses access while a test file loads, and leaves no temporary folder behind', async () => {
    const before = readdirSync(tmpdir()).filter((name) => name.startsWith('automate-tests-'));
    const result = await run('loading', `import tempfile\nprint("FOLDER", tempfile.gettempdir())\nopen(${where('private.txt')})\n`);
    expect(result.exitCode).not.toBe(0);
    expect(filterDiagnostics(result.text).text).toContain(READ);
    const folder = /FOLDER (.+)/.exec(result.text)?.[1]?.trim();
    expect(folder).toContain('automate-tests-');
    expect(existsSync(folder!)).toBe(false);
    expect(readdirSync(tmpdir()).filter((name) => name.startsWith('automate-tests-')).length).toBeLessThanOrEqual(before.length);
  }, 6 * MINUTES);
});
