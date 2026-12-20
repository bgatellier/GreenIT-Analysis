import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test as base, chromium, type BrowserContext } from '@playwright/test';
import type { Entry, Har } from 'har-format';
import { baseURL } from '../config';

// Built extension loaded by the e2e tests (see playwright.config.ts).
const pathToExtension = path.resolve('.output/chrome-mv3');

/**
 * Chromium extensions only load in a persistent context (see
 * https://playwright.dev/docs/chrome-extensions), so the default `context`
 * fixture is replaced with a persistent one carrying the built extension.
 * `extensionId` is read from the manifest V3 background service worker URL.
 */
export const test = base.extend<{
  context: BrowserContext;
  extensionId: string;
  recordHar: (pagePath: string) => Promise<Entry[]>;
}>({
  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext('', {
      channel: 'chromium',
      headless: true,
      baseURL,
      args: [
        `--disable-extensions-except=${pathToExtension}`,
        `--load-extension=${pathToExtension}`,
      ],
    });
    await use(context);
    await context.close();
  },
  extensionId: async ({ context }, use) => {
    let [serviceWorker] = context.serviceWorkers();
    if (!serviceWorker) serviceWorker = await context.waitForEvent('serviceworker');
    const extensionId = serviceWorker.url().split('/')[2];
    if (!extensionId) throw new Error(`Cannot read extension id from ${serviceWorker.url()}`);
    await use(extensionId);
  },
  recordHar: async ({ browser }, use, testInfo) => {
    let captureId = 0;
    await use(async (pagePath) => {
      const harPath = testInfo.outputPath(`capture-${captureId++}.har`);
      const captureContext = await browser.newContext({
        baseURL,
        recordHar: { path: harPath, mode: 'full', content: 'omit' },
      });

      try {
        const page = await captureContext.newPage();
        await page.goto(pagePath);
        await page.waitForLoadState('networkidle');
      } finally {
        // Playwright flushes the HAR file when the context closes.
        await captureContext.close();
      }

      const har = JSON.parse(await readFile(harPath, 'utf8')) as Har;
      return har.log.entries;
    });
  },
});

export { expect } from '@playwright/test';
