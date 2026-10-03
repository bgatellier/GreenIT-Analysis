import { test, expect } from './fixtures';

test('serves fixture files without exposing the rest of the repository', async ({
  request,
}) => {
  expect((await request.get('/test_page.html')).status()).toBe(200);
  expect((await request.get('/server.ts')).status()).toBe(404);
  expect((await request.get('/package.json')).status()).toBe(404);
});
