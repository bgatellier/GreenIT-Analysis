import type { Page } from '@playwright/test';
import type { Entry } from 'har-format';

/**
 * Init script mocking `chrome.devtools.*` for the devtools panel opened as a
 * regular extension page.
 *
 * The native extension APIs exist on extension pages, but `devtools.*` is only
 * injected inside a real DevTools session. Only that surface is mocked:
 * `runtime.connect`, `i18n`, `tabs`, ... stay real so the analysis pipeline
 * (background script, analyseFrame.js injection into the tested tab, ecoIndex
 * computation) runs for real.
 *
 * Chromium exposes both a `chrome` and a `browser` global on extension pages,
 * and the WXT bundle resolves `browser` to whichever has `runtime.id` (the
 * native `browser` global, in recent Chromium versions): the mock is therefore
 * installed on both objects.
 *
 * `tabId` must be the real id of the tested tab: the panel forwards it to the
 * background script, which injects analyseFrame.js into that tab.
 */
export function createDevToolsMockScript(tabId: number, harEntries: Entry[]) {
  return `(() => {
    const devtools = {
      inspectedWindow: {
        tabId: ${tabId},
        getResources: (callback) => callback([]),
      },
      network: {
        getHAR: (callback) => callback({ entries: ${JSON.stringify(harEntries)} }),
      },
    };
    window.chrome = window.chrome || {};
    window.chrome.devtools = devtools;
    if (window.browser) window.browser.devtools = devtools;
  })()`;
}

export interface AnalysisResults {
  domSize: number;
  ecoIndex: number;
  grade: string;
  requestNumber: number;
  responsesSize: string;
  waterConsumption: number;
  greenhouseGasesEmission: number;
}

/** Read the analysis results displayed by the devtools panel. */
export async function readAnalysisResults(panel: Page): Promise<AnalysisResults> {
  return panel.evaluate(() => ({
    domSize: Number(document.getElementById('domSize')?.textContent),
    ecoIndex: Number(document.getElementById('ecoIndex')?.textContent),
    grade: document.getElementById('grade')?.textContent ?? '',
    requestNumber: Number(document.getElementById('requestNumber')?.textContent),
    responsesSize: document.getElementById('responsesSize')?.textContent ?? '',
    waterConsumption: Number(document.getElementById('waterConsumption')?.textContent),
    greenhouseGasesEmission: Number(document.getElementById('greenhouseGasesEmission')?.textContent),
  }));
}
