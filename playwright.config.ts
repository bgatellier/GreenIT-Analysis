import { defineConfig } from '@playwright/test';
import { baseURL, testPagePath } from './tests/e2e/config';

// The extension must be built before running the e2e tests
// (the `test:e2e` mise task depends on `build`).
// Tests are served over HTTP: the extension cannot inject content scripts into
// file:// pages, and file:// produces no capturable network traffic.
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  // Each test launches its own Chromium with the extension loaded: run
  // sequentially to keep resource usage and logs readable.
  workers: 1,
  use: {
    baseURL,
    launchOptions: { channel: 'chromium', headless: true },
  },
  webServer: {
    command: 'bun tests/e2e/server.ts',
    url: `${baseURL}${testPagePath}`,
    reuseExistingServer: false,
  },
});
