/**
 * Minimal HTTP server for the E2E fixtures. Only the fixtures directory is
 * exposed, on the loopback interface. Run with `bun tests/e2e/server.ts`.
 */
import { Buffer } from 'node:buffer';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { baseURL, host, port } from './config';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

const mimeTypes: Record<string, string> = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', baseURL);

    if (url.pathname === '/network-error') {
      request.socket.destroy();
      return;
    }
    if (url.pathname === '/redirect') {
      response.writeHead(302, { location: '/redirect-target.js', 'content-length': 0 });
      response.end();
      return;
    }

    let filePath = path.resolve(root, `.${decodeURIComponent(url.pathname)}`);
    if (url.pathname.endsWith('/')) filePath = path.join(filePath, 'index.html');
    if (!filePath.startsWith(root + path.sep)) throw new Error('forbidden');

    const content = await readFile(filePath);
    const contentType = mimeTypes[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';

    if (url.pathname === '/compressed.css') {
      const compressed = gzipSync(content);
      response.writeHead(200, {
        'content-type': contentType,
        'content-encoding': 'gzip',
        'content-length': compressed.byteLength,
        vary: 'accept-encoding',
        // Read by hasValidCacheHeaders (AddExpiresOrCacheControlHeaders rule).
        'cache-control': 'public, max-age=3600',
      });
      response.end(compressed);
      return;
    }

    const headers: Record<string, string> = {
      'content-type': contentType,
      'content-length': String(content.byteLength),
    };
    if (url.pathname === '/network.html') {
      // Read by getCookiesLength (NoCookieForStaticRessources rule) on the
      // subresource requests that follow this page.
      headers['set-cookie'] = 'e2e=1; path=/';
    }
    response.writeHead(200, headers);
    response.end(content);
  } catch {
    const body = Buffer.from('Not found');
    response.writeHead(404, {
      'content-type': 'text/plain',
      'content-length': body.byteLength,
    });
    response.end(body);
  }
}).listen(port, host, () => {
  console.log(`Serving ${root} on ${baseURL}`);
});
