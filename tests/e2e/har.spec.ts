import { readFile } from 'node:fs/promises';
import type { Entry } from 'har-format';
import { test, expect } from './fixtures';

function getEntry(entries: Entry[], pathname: string): Entry {
  const entry = entries.find((candidate) => new URL(candidate.request.url).pathname === pathname);
  if (!entry) throw new Error(`No HAR entry for ${pathname}`);
  return entry;
}

function getHeader(entry: Entry, name: string): string {
  return entry.response.headers.find(
    (header) => header.name.toLowerCase() === name.toLowerCase(),
  )?.value ?? '';
}

test('captures decoded and encoded sizes, redirects and network failures', async ({
  recordHar,
}) => {
  const entries = await recordHar('/network.html');

  const compressed = getEntry(entries, '/compressed.css');
  const compressedResponse = compressed.response;
  const source = await readFile(new URL('./fixtures/compressed.css', import.meta.url));
  expect(getHeader(compressed, 'content-encoding')).toBe('gzip');
  expect(compressedResponse.content.size).toBe(source.byteLength);
  expect(compressedResponse.bodySize).toBeGreaterThan(0);
  expect(compressedResponse.bodySize).toBeLessThan(compressedResponse.content.size);
  expect(compressedResponse.headersSize).toBeGreaterThan(0);
  expect(compressedResponse._transferSize).toBe(
    compressedResponse.headersSize + compressedResponse.bodySize,
  );
  expect(compressedResponse.content.compression).toBe(
    compressedResponse.content.size - compressedResponse.bodySize,
  );

  const redirect = getEntry(entries, '/redirect');
  const target = getEntry(entries, '/redirect-target.js');
  expect(redirect.response.status).toBe(302);
  expect(new URL(redirect.response.redirectURL).pathname).toBe('/redirect-target.js');
  expect(target.response.status).toBe(200);
  expect(entries.indexOf(redirect)).toBeLessThan(entries.indexOf(target));

  const failure = getEntry(entries, '/network-error');
  expect(failure.response).toMatchObject({
    status: -1,
    _failureText: expect.stringContaining('net::ERR_EMPTY_RESPONSE'),
  });
});
