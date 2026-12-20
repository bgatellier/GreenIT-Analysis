import { test, expect } from './fixtures';
import { createDevToolsMockScript, readAnalysisResults } from './devtools';
import { testPagePath } from '../config';

// Replaces the old manual Jasmine SpecRunner (tests/SpecRunner.html on master):
// a real headless Chromium loads the built extension, the devtools panel is
// opened as an extension page with only chrome.devtools.* mocked, and the
// analysis runs through the real pipeline (background script injecting
// analyseFrameWithBestPractices.js into the tested tab, measures routed back
// to the panel, rules evaluated on the real HAR and frame measures).
//
// Chromium-only for now: there is no Firefox equivalent because WebDriver BiDi
// cannot navigate to moz-extension:// pages (see CONTRIBUTING.md), so the
// panel cannot be opened in the Firefox harness (tests/e2e/firefox/).
test('analyse test_page.html through the real extension pipeline', async ({
  context,
  extensionId,
  recordHar,
}) => {
  // 1. Record traffic with Playwright, then open the same page in the extension
  //    context so the analysis script can measure its DOM.
  const harEntries = await recordHar(testPagePath);
  const page = await context.newPage();
  await page.goto(testPagePath);
  await page.waitForLoadState('networkidle');

  // 2. Resolve the real tab id of the test page: the panel forwards it to the
  //    background script, which injects the analysis script into that tab.
  const serviceWorker =
    context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const tabs = (await serviceWorker.evaluate(() =>
    (globalThis as any).chrome.tabs.query({}),
  )) as { id?: number; url?: string }[];
  const tab = tabs.find((t) => t.url?.includes('test_page.html'));
  if (!tab || tab.id === undefined) throw new Error('Could not find the test page tab');

  // 3. Open the devtools panel as an extension page, mocking only chrome.devtools.*.
  const panel = await context.newPage();
  await panel.addInitScript({ content: createDevToolsMockScript(tab.id, harEntries) });
  await panel.goto(`chrome-extension://${extensionId}/devtools-panel.html`);
  await panel.waitForSelector('#launchAnalyse');

  // 4. Launch the analysis with best practices, like the old e2e test did.
  await panel.check('#analyseBestPracticesCheckBox');
  await panel.click('#launchAnalyse');

  // ecoIndexView is revealed as soon as the HAR measures are in; domSize is
  // only filled once the analysis script has run in the test tab, so wait for it.
  await panel.waitForFunction(
    () => {
      const domSize = document.getElementById('domSize')?.textContent;
      return domSize != null && domSize !== '' && domSize !== '0';
    },
    undefined,
    { timeout: 30000 },
  );

  const results = await readAnalysisResults(panel);

  // 5. Headline metrics, measured for real. requestNumber is a range because
  //    Chromium may or may not fetch favicon.ico; ecoIndex follows it.
  //    domSize is 21 in current Chromium; the old manual SpecRunner expected
  //    22 ("20 elements + 2 svg images"), a value measured in a 2019-era
  //    browser — the fixture and the algorithm are unchanged, but the parsed
  //    DOM differs by one element today.
  expect(results.domSize).toBe(21);
  expect(results.requestNumber).toBeGreaterThanOrEqual(6);
  expect(results.requestNumber).toBeLessThanOrEqual(7);
  // Transferred bytes include response headers; decoded body bytes exclude them.
  expect(results.responsesSize).toBe('48 (47)');
  expect(results.ecoIndex).toBeCloseTo(95.47, 0);
  expect(results.grade).toBe('A');
  expect(results.waterConsumption).toBeCloseTo(1.64, 1);
  expect(results.greenhouseGasesEmission).toBeCloseTo(1.09, 1);

  // 6. Rule outcomes proving the measures really come from the tested tab
  //    (DOM measurements) and from the captured traffic (HAR).
  const ruleComment = (ruleId: string) =>
    panel.evaluate(
      (id) => document.getElementById(`${id}_comment`)?.textContent ?? '',
      ruleId,
    );

  // 2 print stylesheets declared in the fixture, counted in the tested tab.
  expect(await ruleComment('PrintStyleSheet')).toBe('2 print StyleSheet(s) found');
  // test.png displayed at 10x10, detected as resized in the tested tab.
  expect(await ruleComment('DontResizeImageInBrowser')).toBe(
    '1 image(s) resized in browser found',
  );
  // The fixture's broken references (../script/*.js, lib/...) really 404.
  expect(await ruleComment('HttpError')).toContain('HTTP error(s)');
});
