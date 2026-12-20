import { spawn } from 'node:child_process';
import { accessSync, constants, existsSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { test as base } from '@playwright/test';
import { BidiClient } from './bidi';

// Built Firefox extension loaded by the e2e tests (the `test:e2e` mise task
// depends on `build`, which includes `build:firefox`), and the web-ext CLI
// driving it.
const pathToExtension = path.resolve('.output/firefox-mv2');
const webExtBinary = path.resolve('node_modules/.bin/web-ext');

const INSTALL_TIMEOUT_MS = 60_000;
const EXTENSION_ID_TIMEOUT_MS = 20_000;

export interface FirefoxSession {
  /** WebDriver BiDi client connected to the running Firefox. */
  client: BidiClient;
  /** Browsing context id of the initial tab. */
  context: string;
  /**
   * Internal UUID of the temporary add-on: Firefox registers temporary add-ons
   * under a random UUID, and extension pages live under
   * `moz-extension://<extensionId>/...`.
   */
  extensionId: string;
}

/**
 * Resolve the Firefox binary, in order:
 * 1. `FIREFOX_BINARY` env var (explicit override);
 * 2. the Playwright-managed Firefox (`bun playwright install firefox`) — pinned
 *    to the repo's Playwright version, so the most reproducible default;
 * 3. the PATH (`firefox`, `firefox-esr`), then common install locations.
 */
function resolveFirefoxBinary(): string {
  const fromPath = (process.env.PATH ?? '')
    .split(path.delimiter)
    .flatMap((dir) => ['firefox', 'firefox-esr'].map((name) => path.join(dir, name)));
  const candidates = [
    process.env.FIREFOX_BINARY,
    ...playwrightFirefoxCandidates(),
    ...fromPath,
    '/usr/bin/firefox',
    '/usr/bin/firefox-esr',
    '/snap/bin/firefox',
    '/Applications/Firefox.app/Contents/MacOS/firefox',
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.X_OK);
      if (statSync(candidate).isFile()) return candidate;
    } catch {
      // Not executable: try the next candidate.
    }
  }
  throw new Error(
    'No Firefox binary found. Run "bun playwright install firefox", install Firefox, or set FIREFOX_BINARY=/path/to/firefox.',
  );
}

/** Firefox builds installed by Playwright, newest build first. */
function playwrightFirefoxCandidates(): string[] {
  const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH
    ?? path.join(homedir(), '.cache', 'ms-playwright');
  let entries: string[];
  try {
    entries = readdirSync(browsersPath);
  } catch {
    return []; // No Playwright browser cache: nothing to resolve.
  }
  return entries
    .filter((entry) => /^firefox-\d+$/.test(entry))
    .sort((a, b) => Number(b.slice('firefox-'.length)) - Number(a.slice('firefox-'.length)))
    .flatMap((build) => {
      // Layouts used by Playwright per platform.
      const dir = path.join(browsersPath, build, 'firefox');
      return [
        path.join(dir, 'firefox'), // Linux
        path.join(dir, 'Nightly.app', 'Contents', 'MacOS', 'firefox'), // macOS
        path.join(dir, 'firefox.exe'), // Windows
      ];
    });
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address() as AddressInfo;
      server.close(() => resolve(address.port));
    });
  });
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Read the internal UUID Firefox assigned to the temporary add-on. The mapping
 * add-on id -> UUID lives in the profile prefs (`extensions.webextensions.uuids`),
 * flushed to prefs.js some time after the install: poll until it appears.
 */
async function readExtensionId(profile: string, addonId: string | undefined): Promise<string> {
  const deadline = Date.now() + EXTENSION_ID_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const prefs = await readFile(path.join(profile, 'prefs.js'), 'utf8');
      const raw = prefs.match(/user_pref\("extensions\.webextensions\.uuids", "(.*)"\);/)?.[1];
      if (raw) {
        // The pref value is a JSON string containing escaped JSON.
        const mapping = JSON.parse(JSON.parse(`"${raw}"`)) as Record<string, string>;
        const extensionId = (addonId ? mapping[addonId] : undefined)
          ?? Object.entries(mapping).find(([id]) => id.endsWith('@temporary-addon'))?.[1];
        if (extensionId) return extensionId;
      }
    } catch {
      // prefs.js not flushed yet (or read mid-write): retry.
    }
    await sleep(500);
  }
  throw new Error('Could not read the temporary add-on UUID from the Firefox profile prefs');
}

/**
 * Firefox session fixture: launches Firefox headless through `web-ext run`
 * (which installs the built extension as a temporary add-on), then connects a
 * WebDriver BiDi client to it. No Selenium, and no Playwright browser either:
 * Playwright cannot load extensions in Firefox.
 *
 * Teardown kills the whole web-ext/Firefox process group, so no browser is
 * left running after the test.
 */
export const test = base.extend<{ firefox: FirefoxSession }>({
  firefox: async ({}, use, testInfo) => {
    if (!existsSync(path.join(pathToExtension, 'manifest.json'))) {
      throw new Error(`${pathToExtension} not found: run "mise build:firefox" first.`);
    }
    const firefoxBinary = resolveFirefoxBinary();
    const port = await getFreePort();

    const child = spawn(webExtBinary, [
      'run',
      '--source-dir', pathToExtension,
      '--firefox-binary', firefoxBinary,
      '--no-reload',
      '--no-input',
      '--args=--headless',
      '--args=--remote-debugging-port',
      `--args=${port}`,
      '--args=--remote-allow-hosts',
      '--args=127.0.0.1',
      '--verbose',
    ], {
      detached: true,
      env: { ...process.env, MOZ_HEADLESS: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let logs = '';
    child.stdout?.on('data', (chunk: Buffer) => { logs += chunk.toString(); });
    child.stderr?.on('data', (chunk: Buffer) => { logs += chunk.toString(); });
    const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));

    let client: BidiClient | undefined;
    const stop = async () => {
      client?.close();
      if (child.exitCode === null && child.pid !== undefined) {
        // detached: true, so the whole process group (web-ext + Firefox) is killed.
        try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); }
        await Promise.race([exited, sleep(2_000)]);
        if (child.exitCode === null) {
          try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
        }
      }
    };

    try {
      // Wait for the temporary add-on install and for the BiDi server URL.
      // Firefox prints "WebDriver BiDi listening on ws://127.0.0.1:<port>": the
      // actual port can differ from the requested one (web-ext starts its own
      // debugger server on a free port, which can collide), so it is always
      // parsed from the logs. The session endpoint is <url>/session.
      const deadline = Date.now() + INSTALL_TIMEOUT_MS;
      let bidiUrl: string | undefined;
      let addonId: string | undefined;
      while (!logs.includes(' as a temporary add-on') || !bidiUrl) {
        if (child.exitCode !== null) {
          throw new Error(`web-ext exited with code ${child.exitCode} before installing the extension`);
        }
        if (Date.now() >= deadline) {
          throw new Error('Timed out waiting for the extension install and the BiDi server');
        }
        bidiUrl ??= logs.match(/WebDriver BiDi listening on (ws:\/\/\S+)/)?.[1];
        addonId ??= logs.match(/installTemporaryAddon: \{"addon":\{"id":"([^"]+)"/)?.[1];
        await sleep(250);
      }
      if (!bidiUrl) throw new Error('BiDi server URL not found in the web-ext logs');

      client = await BidiClient.connect(`${bidiUrl}/session`);
      const session = await client.call<{ capabilities: Record<string, unknown> }>(
        'session.new',
        { capabilities: {} },
      );
      const profile = session.capabilities['moz:profile'];
      if (typeof profile !== 'string') {
        throw new Error('Firefox did not expose moz:profile in the BiDi session capabilities');
      }

      const tree = await client.call<{ contexts: { context: string }[] }>('browsingContext.getTree');
      const context = tree.contexts[0]?.context;
      if (!context) throw new Error('No browsing context found in Firefox');

      const extensionId = await readExtensionId(profile, addonId);

      await use({ client, context, extensionId });
    } catch (error) {
      await testInfo.attach('web-ext.log', { body: logs, contentType: 'text/plain' }).catch(() => {});
      throw error;
    } finally {
      await stop();
    }
  },
});

export { expect } from '@playwright/test';
