// Starts the scripted app for one browser test, in a process of its own.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base } from '@playwright/test';

const SERVER = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../server/src/__tests__/support/journey-server.ts');

/** The running app and everything it printed. */
export interface Journey { readonly base: string; readonly log: () => string; stop(): Promise<void> }

/** Start the app and wait until it says where it listens. */
export async function startJourney(options: { readonly personal?: readonly string[] } = {}): Promise<Journey> {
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

/** A test with a fresh installation. Set `personal` to plant a Pi sign-in. */
export const test = base.extend<{ personal: readonly string[]; journey: Journey }>({
  personal: [[], { option: true }],
  journey: async ({ personal }, provide) => {
    const journey = await startJourney({ personal });
    await provide(journey);
    await journey.stop();
  },
});
