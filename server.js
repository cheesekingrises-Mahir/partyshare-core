// PartyShare Core — local dev server. Node built-ins only, zero dependencies.
// Run:  node server.js   ->  http://localhost:3000
// Env:  PORT (default 3000), DATA_DIR (default ./data),
//       MAX_UPLOAD_MB / MAX_PARTY_UPLOAD_MB / PARTY_TTL_HOURS /
//       GUEST_IDLE_MINUTES / MAX_SHARES / CREATE_LIMIT_PER_HOUR (optional)
// Local limits: 10 MB per file, 500 MB aggregate per party (serverless: 3 MB/file,
// the UI label comes from /api/config, so it always shows the real limit).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT, 'data');
// Request-body cap is derived from the configured upload limit in main():
// file -> base64 JSON is +33%, plus overhead.

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8',
};

async function main() {
  const { createCore, configFromEnv, formatMB, DEFAULT_CONFIG } =
    await import(pathToFileURL(path.join(ROOT, 'lib/core.mjs')).href);
  const { createDiskStore } = await import(pathToFileURL(path.join(ROOT, 'lib/store-disk.mjs')).href);
  const { selectStore } = await import(pathToFileURL(path.join(ROOT, 'lib/store-firestore.mjs')).href);
  const coreConfig = configFromEnv(process.env); // local: no platform caps
  const core = createCore({ store: selectStore(process.env, createDiskStore(DATA_DIR)), ...coreConfig });
  const maxUploadBytes = coreConfig.maxUploadBytes || DEFAULT_CONFIG.maxUploadBytes;
  const maxBodyBytes = Math.ceil(maxUploadBytes * 4 / 3) + 1024 * 1024;

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);

      if (pathname.startsWith('/api/')) {
        const chunks = [];
        let size = 0;
        let tooBig = false;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > maxBodyBytes) { tooBig = true; break; }
          chunks.push(chunk);
        }
        if (tooBig) {
          res.writeHead(413, { 'content-type': 'application/json; charset=utf-8' });
          return res.end(JSON.stringify({ ok: false, error: `That file is too large. You can share files up to ${formatMB(maxUploadBytes)}.` }));
        }
        const query = Object.fromEntries(url.searchParams.entries());
        const ip = (req.socket && req.socket.remoteAddress) || 'unknown';
        const out = await core.handle(req.method, pathname, query, req.headers, Buffer.concat(chunks), ip);
        res.writeHead(out.status, out.headers);
        return res.end(out.body);
      }

      // Static files from public/ only
      let rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
      const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
      if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== PUBLIC_DIR) {
        res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end('Forbidden');
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404, { 'content-type': 'text/html; charset=utf-8' });
          return res.end('<!doctype html><html lang="en"><meta charset="utf-8"><title>Not found</title><body style="font-family:sans-serif;padding:24px"><h1>Page not found</h1><p><a href="/">Back to home</a></p>');
        }
        res.writeHead(200, {
          'content-type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-cache',
        });
        if (req.method === 'HEAD') return res.end();
        return res.end(data);
      });
    } catch (err) {
      console.error(err);
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: false, error: 'Something went wrong on the server.' }));
    }
  });

  server.listen(PORT, () => {
    const actual = server.address().port;
    console.log(`PartyShare Core running at http://localhost:${actual}`);
    console.log(`Data directory: ${DATA_DIR}`);
  });
}

main().catch((err) => { console.error(err); process.exit(1); });
