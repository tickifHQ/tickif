import { defineConfig } from '@playwright/test';
import { environment, webUrl } from './perf/environment';

// One renderer pass against a production build. `scripts/perf.ts` builds each
// renderer, runs this config repeatedly and writes the comparison report.
export default defineConfig({
  testDir: './perf',
  timeout: 600_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: '../test-results/perf/playwright',
  use: { baseURL: webUrl, trace: 'retain-on-failure', actionTimeout: 15_000 },
  globalSetup: './perf/setup.ts',
  webServer: {
    command: 'pnpm stack',
    url: `${webUrl}/health`,
    reuseExistingServer: false,
    timeout: 300_000,
    env: environment,
    stdout: 'pipe',
    stderr: 'pipe',
    gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 },
  },
});
