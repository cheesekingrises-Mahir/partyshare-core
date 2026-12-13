// Firestore adapter tests with a mocked fetch: fake Google token endpoint
// (verifies the RS256 JWT signature) + fake Firestore REST documents.
// No real credentials: a throwaway RSA keypair is generated per run.
// Run standalone: node test-firestore.mjs   (also run by test-agents.js)
import crypto from 'node:crypto';
import { createCore } from './lib/core.mjs';
import {
  createFirestoreStore, firestoreConfigFromEnv, normalizePrivateKey, selectStore,
} from './lib/store-firestore.mjs';
import { createMemoryStore } from './lib/store-memory.mjs';

function b64urlDecode(s) {
  return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
}

export async function runFirestoreTests(check) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });

  // --- private key newline handling ---
  check('Firestore', 'normalizePrivateKey restores \\n-escaped PEM',
    normalizePrivateKey(pem.replace(/\n/g, '\\n')) === pem.trim());
  check('Firestore', 'normalizePrivateKey strips surrounding quotes',
    normalizePrivateKey(`"${pem.replace(/\n/g, '\\n')}"`) === pem.trim());
  check('Firestore', 'firestoreConfigFromEnv needs all three vars',
    firestoreConfigFromEnv({ FIREBASE_PROJECT_ID: 'p' }) === null &&
    firestoreConfigFromEnv({
      FIREBASE_PROJECT_ID: 'p', FIREBASE_CLIENT_EMAIL: 'a@b.iam.gserviceaccount.com',
      FIREBASE_PRIVATE_KEY: pem.replace(/\n/g, '\\n'),
    }).privateKey === pem.trim());
  check('Firestore', 'selectStore falls back when env incomplete',
    selectStore({}, createMemoryStore()).kind === 'memory');

  // --- fake Google + Firestore ---
  const docs = new Map(); // "collection/id" -> fields object
  let tokenCalls = 0;
  let lastClaims = null;
  const fetchImpl = async (url, opts = {}) => {
    const method = opts.method || 'GET';
    const json = (status, obj) => ({
      ok: status >= 200 && status < 300, status,
      json: async () => obj,
    });
    if (url === 'https://oauth2.googleapis.com/token') {
      tokenCalls++;
      const params = new URLSearchParams(opts.body);
      const assertion = params.get('assertion') || '';
      const [h, c, sig] = assertion.split('.');
      const verified = crypto.verify('RSA-SHA256',
        Buffer.from(`${h}.${c}`), publicKey, b64urlDecode(sig || ''));
      if (!verified) return json(400, { error: 'invalid_grant' });
      lastClaims = JSON.parse(b64urlDecode(c).toString('utf8'));
      return json(200, { access_token: 'fake-access-token', expires_in: 3600 });
    }
    const m = String(url).match(/\/documents\/(.+)$/);
    if (!m) return json(404, {});
    if (!opts.headers || opts.headers.authorization !== 'Bearer fake-access-token') {
      return json(401, { error: { status: 'UNAUTHENTICATED' } });
    }
    const [pathPart, queryPart] = m[1].split('?');
    const segments = pathPart.split('/').map(decodeURIComponent);
    if (segments.length === 1 && method === 'GET') { // list collection
      const prefix = segments[0] + '/';
      const documents = [...docs.entries()]
        .filter(([k]) => k.startsWith(prefix))
        .map(([k, fields]) => ({ name: k, fields }));
      return json(200, { documents });
    }
    const key = segments.join('/');
    if (method === 'GET') {
      return docs.has(key) ? json(200, { name: key, fields: docs.get(key) }) : json(404, {});
    }
    if (method === 'PATCH') {
      const body = JSON.parse(opts.body);
      const merged = { ...(docs.get(key) || {}), ...body.fields };
      docs.set(key, merged);
      return json(200, { name: key, fields: merged });
    }
    if (method === 'DELETE') {
      docs.delete(key);
      return json(200, {});
    }
    return json(405, {});
  };

  const config = firestoreConfigFromEnv({
    FIREBASE_PROJECT_ID: 'test-project',
    FIREBASE_CLIENT_EMAIL: 'svc@test-project.iam.gserviceaccount.com',
    FIREBASE_PRIVATE_KEY: pem.replace(/\n/g, '\\n'), // env-style escaping
  });
  const store = createFirestoreStore(config, { fetchImpl });
  const TEST_ADMIN_PW = 'test-only-admin-pw';
  const core = createCore({ store, adminPassword: TEST_ADMIN_PW });
  const direct = async (method, p, body, token, headers = {}) => {
    const out = await core.handle(method, p, {}, {
      ...(token ? { 'x-token': token } : {}), ...headers,
    }, body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body)), '10.8.0.1');
    let data = null;
    try { data = JSON.parse(out.body); } catch {}
    return { status: out.status, data, body: out.body };
  };

  // --- full flow through the Firestore adapter ---
  const host = await direct('POST', '/api/party/create',
    { name: 'FsHost', email: 'host@example.com' });
  check('Firestore', 'host creates party (doc written)', host.status === 201 &&
    docs.has(`parties/${host.data.code}`), `status=${host.status}`);
  const guest = await direct('POST', '/api/party/join',
    { code: host.data.code, name: 'FsGuest' });
  check('Firestore', 'guest joins with same code', guest.status === 200 &&
    guest.data.party.memberCount === 2, `status=${guest.status}`);
  const msg = await direct('POST', '/api/party/message',
    { code: host.data.code, text: 'ফায়ারস্টোর থেকে হ্যালো' }, guest.data.token);
  check('Firestore', 'guest text share saved', msg.status === 201);
  const codeFile = await direct('POST', '/api/party/code',
    { code: host.data.code, filename: 'main.py', content: 'print("hi")\n' },
    host.data.token);
  check('Firestore', 'host code file saved', codeFile.status === 201,
    `status=${codeFile.status} ${JSON.stringify(codeFile.data)}`);
  const codeId = codeFile.data && (codeFile.data.codeFile?.id || codeFile.data.id);
  const comment = await direct('POST', '/api/party/code/comment',
    { code: host.data.code, codeId, text: 'debug: line 1 ঠিক আছে' }, guest.data.token);
  check('Firestore', 'guest comment on code file saved', comment.status === 201,
    `status=${comment.status} ${JSON.stringify(comment.data)}`);

  // Fresh store instance over the same fake DB = serverless cold start:
  // state must come back from Firestore, not memory.
  const core2 = createCore({
    store: createFirestoreStore(config, { fetchImpl }), adminPassword: TEST_ADMIN_PW,
  });
  const stateOut = await core2.handle('GET', '/api/party/state',
    { code: host.data.code }, { 'x-token': host.data.token }, Buffer.alloc(0), '10.8.0.2');
  const state = JSON.parse(stateOut.body);
  check('Firestore', 'cold-start instance reads party back (members/shares/code/comments)',
    stateOut.status === 200 && state.party.memberCount === 2 &&
    state.party.shares.some((s) => (s.text || '').includes('ফায়ারস্টোর')) &&
    state.party.codeFiles.length === 1 &&
    state.party.codeFiles[0].comments.length === 1,
    `status=${stateOut.status}`);

  // File upload/download incl. chunking (>600 KB raw -> multiple chunk docs)
  const big = crypto.randomBytes(700 * 1024);
  const up = await direct('POST', '/api/party/upload', {
    code: host.data.code, filename: 'বড়-ফাইল.bin.txt', mime: 'text/plain',
    dataBase64: big.toString('base64'),
  }, host.data.token);
  check('Firestore', '700KB upload stored as chunk docs', up.status === 201 &&
    [...docs.keys()].filter((k) => k.includes('__')).length >= 2,
    `status=${up.status}`);
  const shareId = up.data.share.id;
  const dlOut = await core2.handle('GET', '/api/party/download',
    { code: host.data.code, shareId }, { 'x-token': guest.data.token },
    Buffer.alloc(0), '10.8.0.3');
  check('Firestore', 'download byte-identical from chunks',
    dlOut.status === 200 && Buffer.compare(Buffer.from(dlOut.body), big) === 0);

  // Admin overview through listParties
  const adminOut = await core2.handle('GET', '/api/admin/overview', {},
    { 'x-admin-password': TEST_ADMIN_PW }, Buffer.alloc(0), '10.8.0.4');
  const admin = JSON.parse(adminOut.body);
  check('Firestore', 'admin overview lists party + members',
    adminOut.status === 200 &&
    admin.parties.some((p) => p.code === host.data.code && p.memberCount === 2));

  // Token caching: many calls above, exactly one mint per store instance
  check('Firestore', 'access token cached (2 mints for 2 store instances)',
    tokenCalls === 2, `tokenCalls=${tokenCalls}`);
  check('Firestore', 'JWT claims: iss/sub/scope/aud correct',
    lastClaims && lastClaims.iss === config.clientEmail &&
    lastClaims.scope.includes('datastore') &&
    lastClaims.aud === 'https://oauth2.googleapis.com/token');

  // Oversized party state -> clear English error, not a raw API failure
  const huge = {
    code: '123456', createdAt: new Date().toISOString(),
    members: [], shares: [{ id: 'x', type: 'text', text: 'অ'.repeat(600000) }],
    codeFiles: [],
  };
  let hugeErr = null;
  try { await store.saveParty(huge); } catch (e) { hugeErr = e; }
  check('Firestore', 'oversized party state rejected with English error',
    !!hugeErr && /too large/i.test(hugeErr.userMessage || '') && hugeErr.status === 413);

  // End party removes party doc + file docs
  const end = await direct('POST', '/api/party/end',
    { code: host.data.code }, host.data.token);
  check('Firestore', 'end party deletes party + file docs',
    end.status === 200 && !docs.has(`parties/${host.data.code}`) &&
    ![...docs.keys()].some((k) => k.startsWith('partyshare_files/')));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  let passed = 0; let failed = 0;
  await runFirestoreTests((agent, label, ok, detail) => {
    if (ok) { passed++; console.log(`[PASS] ${agent}: ${label}`); }
    else { failed++; console.log(`[FAIL] ${agent}: ${label}${detail ? ' — ' + detail : ''}`); }
  });
  console.log(`\nFirestore tests: ${passed} passed, ${failed} failed`);
  if (failed) process.exit(1);
}
