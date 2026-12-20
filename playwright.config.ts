import { defineConfig } from '@playwright/test';
import { baseURL, testPagePath } from './tests/e2e/config';

// The extension must be built before running the e2e tests
// (the `test:e2e` mise task depends on `build`, which builds both browser
// targets, and `test:install-browsers` installs Chromium + Firefox via
// Playwright).
// Tests are served over HTTP: the extension cannot inject content scripts into
// file:// pages, and file:// produces no capturable network traffic.
//
// Three projects share this config, the fixture HTTP server and the runner,
// mirroring the tests/e2e/ layout (one directory per project, shared code at
// the root):
// - chromium: Playwright drives a real Chromium with the extension loaded
//   (Playwright cannot load extensions in Firefox) — tests/e2e/chromium/;
// - firefox: a custom fixture (tests/e2e/firefox/) launches Firefox through
//   web-ext and drives it over WebDriver BiDi, without Selenium;
// - shared: browser-agnostic specs (tests/e2e/shared/), which run once,
//   outside any browser project.
export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.ts',
  // Each test launches its own browser with the extension loaded: run
  // sequentially to keep resource usage and logs readable.
  workers: 1,
  use: {
    baseURL,
  },
  webServer: {
    command: 'bun tests/e2e/server.ts',
    url: `${baseURL}${testPagePath}`,
    reuseExistingServer: false,
  },
  projects: [
    {
      name: 'chromium',
      testMatch: 'chromium/**/*.spec.ts',
      use: { launchOptions: { channel: 'chromium', headless: true } },
    },
    {
      name: 'firefox',
      testMatch: 'firefox/**/*.spec.ts',
      // Launching Firefox through web-ext is slower than a Playwright browser.
      timeout: 120_000,
    },
    {
      name: 'shared',
      // Browser-agnostic specs (e.g. the fixture server spec).
      testMatch: 'shared/**/*.spec.ts',
    },
  ],
});
