// Starts the scripted app for one browser test, in a process of its own.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as base, type Page } from '@playwright/test';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../server/src/__tests__/support/journey-server.ts');

/** Nothing may make the page scroll sideways. */
export async function expectNoSidewaysScroll(page: Page): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
}

/** The running app and everything it printed. */
export interface Journey { readonly base: string; readonly log: () => string; stop(): Promise<void> }

/** One file the scripted run makes, and what the script says about it. */
export interface ScriptedResult { readonly filename: string; readonly title: string; readonly content: string; readonly reads: string; readonly notes?: readonly string[] }
/** Apps that are already kept, and the files that each later AI session hands over (FEAT-125). */
export interface AppScenario { readonly kept?: readonly { readonly name: string; readonly html: string; readonly data?: unknown }[]; readonly sessions?: readonly (readonly string[])[] }
/** Whether the script uses a site and a folder, or first hides an address and never fixes it (FEAT-123). */
export type AccessCase = 'site-and-folder' | 'hidden-then-fixed';
interface JourneyOptions { readonly personal?: readonly string[]; readonly result?: ScriptedResult; readonly setting?: boolean; readonly access?: AccessCase; readonly library?: boolean; readonly apps?: AppScenario }

/** Start the app and wait until it says where it listens. */
export async function startJourney(options: JourneyOptions = {}): Promise<Journey> {
  const child = spawn(process.execPath, ['--import', 'tsx', SERVER, JSON.stringify(options)], { cwd: path.dirname(SERVER), stdio: ['pipe', 'pipe', 'pipe'] });
  let output = '';
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const address = new Promise<string>((resolve, reject) => {
    const read = (chunk: Buffer): void => {
      output += chunk.toString();
      const ready = /^JOURNEY (.+)$/m.exec(output);
      if (ready) resolve((JSON.parse(ready[1]!) as { base: string }).base);
    };
    child.stdout.on('data', read);
    child.stderr.on('data', read);
    child.once('exit', () => reject(new Error(`The journey server stopped:\n${output}`)));
  });
  return { base: await address, log: () => output, stop: async () => { child.stdin.end(); await exited; } };
}

/** A test with a fresh installation. Set `personal` to plant a Pi sign-in, `result` to start connected and choose what the script makes, `setting` to start connected with a script that has a setting, `access` for one that uses more than its file, or `library` for one whose AI first asks for a library. */
export const test = base.extend<{ personal: readonly string[]; result: ScriptedResult | undefined; setting: boolean; access: AccessCase | undefined; library: boolean; journey: Journey }>({
  personal: [[], { option: true }],
  result: [undefined, { option: true }],
  setting: [false, { option: true }],
  access: [undefined, { option: true }],
  library: [false, { option: true }],
  journey: async ({ personal, result, setting, access, library }, provide) => {
    const journey = await startJourney({ personal, result, setting, access, library });
    await provide(journey);
    await journey.stop();
  },
});
