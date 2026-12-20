// Browser-agnostic: tests the shared fixture server (tests/e2e/server.ts) via
// the built-in `request` fixture only. Runs in the `shared` Playwright project
// (see playwright.config.ts), not in a browser project.
import { test, expect } from '@playwright/test';

test('serves fixture files without exposing the rest of the repository', async ({
  request,
}) => {
  expect((await request.get('/test_page.html')).status()).toBe(200);
  expect((await request.get('/server.ts')).status()).toBe(404);
  expect((await request.get('/package.json')).status()).toBe(404);
});
