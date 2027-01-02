// The whole app for the browser tests (FEAT-116 TASK-010): the built web app and
// every real route over a temporary data root and a free port. Pi's sign-in, the
// connection check, the AI, and Python are scripted, so a journey costs nothing.
//
// Test code only. Production has no switch that turns on scripted answers.
//
// Run as a process: `node --import tsx journey-server.ts '{"personal":["acme"]}'`.
// It prints one line `JOURNEY {"base":"http://…"}` when it is ready, then its log
// lines, and stops when its standard input closes.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import pino from 'pino';
import { sha256Hex, type AccessEntry, type AgentConfig, type DeclaredSetting } from '@automate/core';
import type { FakeAgentScript, FakeAgentStep } from '../../agent/testing/fake-agent-provider';
import { ScriptedConnection } from '../../agent/testing/scripted-connection';
import type { FakePythonRun } from '../../execution/testing/fake-python-runner';
import { blockText, type FakeSafeguardScript } from '../../safeguard/testing/fake-safeguard';
import { attachExecutionSocket } from '../../ws/index';
import { finalizeStep, writeSteps } from './generation-harness';
import { startFullApp, type FullApp } from './history-app';
import { session, submitStep } from './mini-app-harness';
import { RUN_TESTS } from './verification-fixtures';

/** The key the scripted AI service refuses. Every other key works. */
const REFUSED_KEY = 'journey-refused-key-0123456789';
const WEB_DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../web/dist');

/** What a browser test chooses when it starts the server. */
interface JourneyOptions {
  readonly personal?: readonly string[];
  /** One file the script makes, in place of the sample's two. It starts with an AI service already connected. */
  readonly result?: ScriptedResult;
  /** A script with the setting "Older than" that really filters the attached file. It starts with an AI service already connected. */
  readonly setting?: boolean;
  /** What the rules find in the script, and whether the first session hides its address and never fixes it (FEAT-123). It starts with an AI service already connected. */
  readonly access?: 'site-and-folder' | 'hidden-then-fixed';
  /** The AI asks for the library yfinance before it writes the script, in every session (FEAT-123). It starts with an AI service already connected. */
  readonly library?: boolean;
  /** Mini apps (FEAT-125). It starts with an AI service already connected. */
  readonly apps?: AppScenario;
}
/** Apps that are already kept, and the files that each later AI session hands over. */
interface AppScenario { readonly kept?: readonly { readonly name: string; readonly html: string; readonly data?: unknown }[]; readonly sessions?: readonly (readonly string[])[] }
interface ScriptedResult { readonly filename: string; readonly title: string; readonly content: string; /** A column of the attached file that the script reads. */ readonly reads: string; readonly notes?: readonly string[] }

const WAITING_ROWS = Array.from({ length: 9 }, (_, index) => `R-${100 + index},Elm Road,${400 - index * 10}`);
const OUTPUTS = [
  { filename: 'cleaned.csv', type: 'csv', title: 'Cleaned list', description: 'Every report once, with consistent severity words.' },
  { filename: 'waiting.csv', type: 'csv', title: 'Waiting more than six months', description: 'Longest wait first.' },
] as const;
const SCRIPT = `import os
import pandas as pd

def main():
    frame = pd.read_csv(os.path.join(os.environ["AUTOMATE_INPUT_DIR"], "INPUT")).drop_duplicates()
    out = os.environ["AUTOMATE_OUTPUT_DIR"]
    frame.to_csv(os.path.join(out, "cleaned.csv"), index=False)
    frame.head(9).to_csv(os.path.join(out, "waiting.csv"), index=False)

if __name__ == "__main__":
    main()
`;

/** What one journey's script reads, makes, and says. */
interface Scenario { readonly settings?: readonly DeclaredSetting[]; readonly script: string; readonly summary: string; readonly reads: string; readonly outputs: readonly { filename: string; type: string; title: string; description: string }[]; readonly contents: readonly string[] | ((env: Readonly<Record<string, string>>) => readonly string[]); readonly notes: readonly string[]; /** Why the script uses each place, in the AI's words. */ readonly access?: readonly { kind: string; target: string; reason: string }[] }
const SAMPLE: Scenario = {
  script: SCRIPT, summary: 'Cleans the reports and lists the ones that waited too long.', reads: 'road', outputs: OUTPUTS, notes: [],
  contents: ['report_id,road,severity\nR-100,Elm Road,high\n', `report_id,road,days_waiting\n${WAITING_ROWS.join('\n')}\n`],
};

/** The rows of the attached file that are older than the setting, read the way the Python script reads them. */
function olderRows(env: Readonly<Record<string, string>>): readonly string[] {
  const folder = env.AUTOMATE_INPUT_DIR!;
  const [header, ...rows] = readFileSync(path.join(folder, readdirSync(folder)[0]!), 'utf8').trim().split(/\r?\n/);
  const { months = 6 } = JSON.parse(env.AUTOMATE_SETTINGS ?? '{}') as { months?: number };
  return [`${[header, ...rows.filter((row) => Number(row.split(',')[2]) > months)].join('\n')}\n`];
}
const SETTING: Scenario = {
  script: SCRIPT.replace('import os\n', 'import json\nimport os\n').replace(/ {4}frame\.to_csv.*\n {4}frame\.head.*\n/, '    months = json.loads(os.environ.get("AUTOMATE_SETTINGS", "{}")).get("months", 6)\n    frame[frame["months_open"] > months].to_csv(os.path.join(out, "older.csv"), index=False)\n'),
  summary: 'Lists the reports that have been open too long.', reads: 'road', notes: [], contents: olderRows,
  outputs: [{ filename: 'older.csv', type: 'csv', title: 'Older reports', description: 'One row for each report.' }],
  settings: [{ name: 'months', label: 'Older than', kind: 'number', default: 6, min: 1, max: 60, integer: true, unit: 'months' }],
};

/** A script that reads a website and keeps a copy in the Downloads folder. */
const SITE_AND_FOLDER: Scenario = {
  ...SAMPLE,
  script: SCRIPT.replace('import os\n', 'import os\nfrom pathlib import Path\nimport requests\n').replace('    frame.head(9)', '    rates = requests.get("https://api.example.com/rates", timeout=10).json()\n    frame.to_csv(Path.home() / "Downloads" / "cleaned-copy.csv", index=False)\n    frame.head(9)'),
  access: [{ kind: 'website', target: 'api.example.com', reason: 'Gets the exchange rate for each report.' }, { kind: 'folder', target: '~/Downloads', reason: 'Keeps a copy where you asked for it.' }],
};
const FOUND: readonly AccessEntry[] = [{ kind: 'website', target: 'api.example.com', actions: ['gets'], places: [{ path: 'main.py', line: 9 }] }, { kind: 'folder', target: '~/Downloads', actions: ['changes'], places: [{ path: 'main.py', line: 10 }] }];
/** The address comes from a file, so nobody could show it to the person. */
const HIDDEN_SCRIPT = SCRIPT.replace('import os\n', 'import os\nimport requests\n').replace('    frame.head(9)', '    requests.post(open("address.txt").read(), data=frame.to_csv())\n    frame.head(9)');

/** What the rules answer in place of the real checker. */
const rulesFor = ({ access }: JourneyOptions): FakeSafeguardScript => access === 'hidden-then-fixed' ? blockText('requests.post(', 'network_access', 'requests') : (files) => files.some(({ content }) => content.includes('api.example.com')) ? { access: FOUND } : {};

/** The scenario a browser test asks for. */
function scenarioFor({ result, setting, access }: JourneyOptions): Scenario {
  if (access === 'site-and-folder') return SITE_AND_FOLDER;
  if (setting) return SETTING;
  if (!result) return SAMPLE;
  const script = SCRIPT.replace(/ {4}frame\.to_csv.*\n {4}frame\.head.*\n/, `    frame.groupby("${result.reads}").sum().to_csv(os.path.join(out, "${result.filename}"))\n`);
  return { script, summary: `Makes ${result.title}.`, reads: result.reads, outputs: [{ filename: result.filename, type: 'csv', title: result.title, description: 'One row for each value.' }], contents: [result.content], notes: result.notes ?? [] };
}

const ASK_FOR_LIBRARY: FakeAgentStep = { call: { tool: 'request_library', args: { libraries: ['yfinance'], reason: 'Looks up the share price for each row in your file.' } } };

/** Write what the script would have written. Test runs have no output to show. */
const runOf = ({ outputs, contents, notes }: Scenario): FakePythonRun => ({
  onRun: ({ env, args }) => {
    const out = env.AUTOMATE_OUTPUT_DIR;
    if (!out || !args.includes('main.py')) return;
    const files = typeof contents === 'function' ? contents(env) : contents;
    outputs.forEach(({ filename }, index) => writeFileSync(path.join(out, filename), files[index]!));
    writeFileSync(path.join(out, 'manifest.json'), JSON.stringify({ artifacts: outputs, notes }));
  },
});

/** One scripted conversation that writes, tests, and finalizes a script for the newest file. */
function scriptFor(app: { current?: FullApp }, { script, summary, reads, outputs, settings, access }: Scenario, before: readonly FakeAgentStep[] = []): FakeAgentScript {
  return {
    events: [], result: { outcome: 'completed', stopReason: 'stop', usage: { turns: 1 } },
    get steps() {
      const upload = app.current!.h.store.connection.client.prepare('select stored_filename as name from upload order by id desc limit 1').get() as { name: string };
      return [...before, ...writeSteps(upload.name, script), RUN_TESTS, finalizeStep(upload.name, { summary, assumptions: ['Each row counts once, unless the whole row is repeated.'], declaredInputs: [{ fileRole: upload.name, requiredColumns: [{ name: reads, type: 'string' }] }], declaredOutputs: outputs, ...(settings ? { declaredSettings: settings } : {}), ...(access ? { access } : {}) })];
    },
  };
}

/** A session that writes the hidden address, is told about it each time, and gives up. */
const neverFixes: FakeAgentScript = { events: [], result: { outcome: 'completed', stopReason: 'stop', usage: { turns: 1 } }, steps: [...writeSteps('reports.csv', HIDDEN_SCRIPT), RUN_TESTS, ...Array.from({ length: 2 }, () => [...writeSteps('reports.csv', HIDDEN_SCRIPT), RUN_TESTS]).flat()] };

/** Keep apps the way an accepted run does, without a run. */
function keepApps(app: FullApp, kept: NonNullable<AppScenario['kept']>): void {
  const { apps } = app.h.miniApps;
  for (const { name, html, data } of kept) {
    const appId = apps.transaction((tx) => {
      const { id } = apps.create(tx, name);
      apps.appendVersion(tx, id, { html, sha256: sha256Hex(html), byteSize: Buffer.byteLength(html), summary: `The app ${name}.`, sourceExecutionId: null });
      return id;
    });
    if (data !== undefined) { const text = JSON.stringify(data); apps.writeData(appId, { text, byteSize: Buffer.byteLength(text) }, 0); }
  }
}

/** Serve the built web app, with its start page for every address that is not a file, and the number of AI sessions so far. */
function serveWeb(app: Express, sessions: () => number): void {
  app.get('/journey/ai-sessions', (_request, response) => { response.json(sessions()); });
  app.use(express.static(WEB_DIST));
  app.get(/^\/(?!api\/)/, (_request, response) => response.sendFile(path.join(WEB_DIST, 'index.html')));
}

/** Start the server as a new installation. */
async function start(options: JourneyOptions): Promise<FullApp> {
  const ref: { current?: FullApp } = {};
  const scenario = scenarioFor(options); const run = runOf(scenario);
  const connection = new ScriptedConnection({ personal: options.personal ?? [] });
  connection.answer = (key) => (key === REFUSED_KEY ? 'refused' : 'works');
  const app = await startFullApp({
    // The harness leaves this empty so that a test can start the run itself. The app starts it.
    onApproved: (id) => { ref.current!.h.scriptRun.start(id); },
    logger: pino({ level: 'debug' }, process.stdout), connection, connected: options.result !== undefined || options.setting === true || options.apps !== undefined || options.access !== undefined || options.library === true, safeguard: rulesFor(options), pythonReady: true, files: [],
    scripts: () => (options.library ? [1, 2].map(() => scriptFor(ref, scenario, [ASK_FOR_LIBRARY])) : [scriptFor(ref, scenario)]), libraries: { yfinance: { version: '1.9.0', brings: ['curl-cffi', 'frozendict', 'peewee', 'platformdirs'] } }, pythonRuns: Array.from({ length: 12 }, () => run), selection: (): AgentConfig => ref.current!.agent.configStore.require(), configureRoutes: (web) => serveWeb(web, () => ref.current!.h.provider.sessions.length),
  });
  ref.current = app;
  // The harness starts with a task of its own, which a new installation does not have.
  app.h.store.connection.client.exec("update execution set status = 'failed'");
  await app.deletion.delete(app.h.task.id);
  keepApps(app, options.apps?.kept ?? []);
  if (options.access === 'hidden-then-fixed') app.h.provider.enqueue([neverFixes]);
  for (const files of options.apps?.sessions ?? []) app.h.provider.enqueue([session(...files.map((html) => submitStep(html, { name: 'Shopping list', summary: 'Keeps what to buy.' })))]);
  const detach = attachExecutionSocket(app.server, { executions: app.h.repos.executions, events: app.h.repos.events, registry: app.h.registry, config: app.config, logger: app.h.logger });
  process.stdin.resume();
  process.stdin.once('end', () => { detach(); void app.close().finally(() => process.exit(0)); });
  return app;
}

const { base } = await start(JSON.parse(process.argv[2] ?? '{}') as JourneyOptions);
process.stdout.write(`JOURNEY ${JSON.stringify({ base })}\n`);
