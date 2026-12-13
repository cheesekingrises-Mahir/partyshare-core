// Vercel serverless adapter (Node req/res). Store: Firestore when the three
// FIREBASE_* env vars are set (persistent), else in-memory (demo only: data
// does NOT persist across instances/restarts).
// vercel.json rewrites /api/* here and passes the original path as ?__path=
//
// Upload limit: Vercel caps request bodies at 4.5 MB, and uploads travel as
// base64 JSON (+33%), so the honest per-file ceiling is ~3.3 MB. We configure
// 3 MB and the UI label is driven by /api/config, so it always shows the real
// limit. Env vars may lower limits, never raise them past these caps.
import {
  createCore, configFromEnv, SERVERLESS_MAX_UPLOAD_BYTES,
} from '../lib/core.mjs';
import { createMemoryStore } from '../lib/store-memory.mjs';
import { selectStore } from '../lib/store-firestore.mjs';

const core = createCore({
  store: selectStore(process.env, createMemoryStore()),
  // Per-file cap only: the 500 MB party quota is aggregate (many files),
  // enforced in core against Firestore-backed storage.
  ...configFromEnv(process.env, {
    maxUploadBytes: SERVERLESS_MAX_UPLOAD_BYTES, // 3 MB per file
  }),
});

export const config = { api: { bodyParser: false } };

export default async function handler(req, res) {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    let pathname = url.pathname;
    const original = url.searchParams.get('__path');
    if (original && original.startsWith('/api/')) pathname = original;
    url.searchParams.delete('__path');
    const query = Object.fromEntries(url.searchParams.entries());
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'unknown';

    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      // 3 MB file -> ~4 MB base64 JSON; cap just under Vercel's 4.5 MB ceiling.
      if (size > 4.4 * 1024 * 1024) {
        res.writeHead(413, { 'content-type': 'application/json; charset=utf-8' });
        return res.end(JSON.stringify({ ok: false, error: 'That file is too large. You can share files up to 3 MB.' }));
      }
      chunks.push(chunk);
    }
    const out = await core.handle(req.method, pathname, query, req.headers, Buffer.concat(chunks), ip);
    res.writeHead(out.status, out.headers);
    res.end(out.body);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'Something went wrong on the server.' }));
  }
}
