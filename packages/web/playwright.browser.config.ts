import { defineConfig } from '@playwright/test';

// What only a real browser can prove about mini apps: that an app cannot send
// anything out, and that its private channel works. Run with `pnpm test:browser`.
// It needs the Chrome and Edge already installed on this computer, because the
// list of browsers that may keep an app's data names those two.
export default defineConfig({
  testDir: 'src/__tests__/browser',
  testMatch: '*.spec.ts',
  outputDir: 'test-results',
  fullyParallel: true,
  // Each worker has a browser of its own, and a busy computer makes the slow ways out slower.
  workers: 4,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: 'list',
  projects: [
    { name: 'Chrome', use: { channel: 'chrome' } },
    { name: 'Edge', use: { channel: 'msedge' } },
  ],
});
