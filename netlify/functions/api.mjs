// Netlify Functions v2 adapter. Store: Firestore when the three FIREBASE_*
// env vars are set (persistent), else in-memory (demo only: data does NOT
// persist across instances/restarts).
//
// Upload limit: Netlify Functions cap request bodies at ~6 MB, and uploads
// travel as base64 JSON (+33%), so the honest per-file ceiling is ~4.4 MB.
// We configure 3 MB (same safe limit as Vercel) and the UI label is driven
// by /api/config, so it always shows the real limit. Env vars may lower
// limits, never raise them past these caps (see configFromEnv).
import {
  createCore, configFromEnv, SERVERLESS_MAX_UPLOAD_BYTES,
} from '../../lib/core.mjs';
import { createMemoryStore } from '../../lib/store-memory.mjs';
import { selectStore } from '../../lib/store-firestore.mjs';

const core = createCore({
  store: selectStore(process.env, createMemoryStore()),
  // Per-file cap only: the 500 MB party quota is aggregate (many files),
  // enforced in core against Firestore-backed storage.
  ...configFromEnv(process.env, {
    maxUploadBytes: SERVERLESS_MAX_UPLOAD_BYTES, // 3 MB per file
  }),
});

export default async (req) => {
  const url = new URL(req.url);
  const pathname = url.pathname; // config.path serves this at /api/* directly
  const query = Object.fromEntries(url.searchParams.entries());
  const headers = {};
  req.headers.forEach((v, k) => { headers[k.toLowerCase()] = v; });
  const ip = headers['x-forwarded-for']?.split(',')[0]?.trim() || 'unknown';
  const body = req.method === 'GET' || req.method === 'HEAD'
    ? Buffer.alloc(0)
    : Buffer.from(await req.arrayBuffer());

  const out = await core.handle(req.method, pathname, query, headers, body, ip);
  return new Response(out.body, { status: out.status, headers: out.headers });
};

export const config = { path: '/api/*' };
