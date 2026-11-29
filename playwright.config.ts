import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  outputDir: './artifacts/browser-results',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'artifacts/browser-report', open: 'never' }],
  ],
  use: { browserName: 'chromium', trace: 'off', screenshot: 'only-on-failure' },
  projects: [
    {
      name: 'desktop',
      use: {
        baseURL: 'http://127.0.0.1:8791',
        viewport: { width: 1440, height: 1000 },
      },
    },
    {
      name: 'mobile',
      use: {
        baseURL: 'http://127.0.0.1:8792',
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: [8791, 8792].map((port) => ({
    command: `node tests/browser/server.mjs --port ${port}`,
    url: `http://127.0.0.1:${port}/health`,
    reuseExistingServer: false,
    timeout: 30_000,
    gracefulShutdown: { signal: 'SIGTERM', timeout: 5_000 },
  })),
});
