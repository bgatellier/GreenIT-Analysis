import { test, expect } from './fixtures';
import type { BidiEvaluateResult } from './bidi';
import { baseURL, testPagePath } from '../config';

// Smoke test for the Firefox harness (web-ext + WebDriver BiDi, no Selenium).
// The fixture only yields a session once web-ext has installed the built
// extension as a temporary add-on and Firefox has registered it (internal UUID
// read from the profile prefs); the test then drives a real page over BiDi.
test('installs the built extension and evaluates in a fixture page over BiDi', async ({
  firefox,
}) => {
  expect(firefox.extensionId).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
  );

  const navigation = await firefox.client.call<{ url: string }>('browsingContext.navigate', {
    context: firefox.context,
    url: `${baseURL}${testPagePath}`,
    wait: 'complete',
  });
  expect(navigation.url).toBe(`${baseURL}${testPagePath}`);

  const evaluation = await firefox.client.call<BidiEvaluateResult>('script.evaluate', {
    expression: `document.querySelectorAll('link[rel="stylesheet"]').length`,
    target: { context: firefox.context },
    awaitPromise: false,
    resultOwnership: 'none',
  });
  expect(evaluation.type).toBe('success');
  // test_page.html declares 4 stylesheet links (3 jasmine.css + 1 empty href).
  expect(evaluation.result?.value).toBe(4);
});
