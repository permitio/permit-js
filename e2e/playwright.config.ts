import { defineConfig, devices } from '@playwright/test';

const ci = Boolean(process.env['CI']);

export default defineConfig({
  testIgnore: 'old-versions/**',
  forbidOnly: ci,
  fullyParallel: true,
  workers: 3,
  timeout: 20_000,
  reporter: ci ? [['list'], ['github']] : 'list',
  use: {
    // The stand-in makes its own certificate for each run.
    ignoreHTTPSErrors: true,
  },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'] },
    { name: 'firefox', use: devices['Desktop Firefox'] },
    { name: 'webkit', use: devices['Desktop Safari'] },
  ],
});
