import { defineConfig, devices } from '@playwright/test';

// Browser tests for the few journeys that must never break. Run them with
// `pnpm test:e2e`, which builds the web app first. The browser comes from
// `pnpm --filter @automate/web exec playwright install chromium`; set
// E2E_BROWSER_CHANNEL=chrome (or msedge) to use one that is already installed.
const { E2E_BROWSER_CHANNEL: channel, CI } = process.env;

export default defineConfig({
  testDir: 'src/__tests__/e2e',
  testMatch: '*.e2e.ts',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: Boolean(CI),
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  use: { actionTimeout: 15_000, ...devices['Desktop Chrome'], ...(channel ? { channel } : {}), trace: 'retain-on-failure' },
});
