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

function getRequestHeader(entry: Entry, name: string): string {
  return entry.request.headers.find(
    (header) => header.name.toLowerCase() === name.toLowerCase(),
  )?.value ?? '';
}

// Pins only the HAR fields the extension reads (devtools-panel/main.js and
// the harReceived rules), so a browser upgrade that changes the capture
// fails here instead of silently skewing the eco-index.
test('exposes the HAR fields consumed by the eco-index and best-practices rules', async ({
  recordHar,
}) => {
  const entries = await recordHar('/network.html');

  // main.js takes the analyzed page URL from the first entry.
  const [first] = entries;
  if (!first) throw new Error('No HAR entry for the page itself');
  expect(new URL(first.request.url).pathname).toBe('/network.html');

  // getHeaderWithName (utils.js) iterates the headers arrays with forEach:
  // the rules crash if a browser omits them.
  for (const entry of entries) {
    expect(Array.isArray(entry.request.headers)).toBe(true);
    expect(Array.isArray(entry.response.headers)).toBe(true);
  }

  // Sizes feeding responsesSize / responsesSizeUncompress (main.js):
  // _transferSize selects the Chromium branch, bodySize is the fallback and
  // content.size is the decoded size.
  const compressed = getEntry(entries, '/compressed.css');
  const source = await readFile(new URL('../fixtures/compressed.css', import.meta.url));
  expect(compressed.response.content.size).toBe(source.byteLength);
  expect(compressed.response._transferSize).toBeGreaterThan(0);
  expect(compressed.response.bodySize).toBeGreaterThan(0);

  // Response header fields read by the rules: content-encoding drives
  // isResourceCompressed (CompressHttp), content-type drives StyleSheets,
  // isStaticRessource and isCompressibleResource, and httpVersion drives
  // UseHttp2.
  expect(getHeader(compressed, 'content-encoding')).toBe('gzip');
  expect(getHeader(compressed, 'content-type')).toContain('text/css');
  expect(compressed.response.httpVersion).toMatch(/HTTP\/1/);

  // Headers read by the cache and cookie rules: hasValidCacheHeaders
  // (AddExpiresOrCacheControlHeaders) reads cache-control, and getCookiesLength
  // (NoCookieForStaticRessources) reads the cookie request header that the
  // /network.html response sets on its subresource requests.
  expect(getHeader(compressed, 'cache-control')).toContain('max-age=3600');
  expect(getRequestHeader(compressed, 'cookie')).toContain('e2e=1');

  // content-type read by getImageTypeFromResource (OptimizeBitmapImages rule),
  // which also uses content.size to compute the optimisation gains.
  const image = getEntry(entries, '/test.png');
  expect(getHeader(image, 'content-type')).toContain('image/png');
  expect(image.response.content.size).toBeGreaterThan(0);

  // content-type read by isFontResource and content.size by the
  // UseStandardTypefaces rule.
  const font = getEntry(entries, '/font.woff2');
  expect(getHeader(font, 'content-type')).toContain('font/woff2');
  expect(font.response.content.size).toBeGreaterThan(0);

  // Statuses read by the HttpError (>= 400) and NoRedirect (301/302/303/307) rules.
  const redirect = getEntry(entries, '/redirect');
  expect(redirect.response.status).toBe(302);
  expect(getEntry(entries, '/redirect-target.js').response.status).toBe(200);

  // A failed request still yields an entry with a numeric status, so the
  // rules' status comparisons keep working.
  const failure = getEntry(entries, '/network-error');
  expect(typeof failure.response.status).toBe('number');
});
