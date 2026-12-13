// Firestore store adapter (production, Netlify / Vercel serverless).
// Zero npm dependencies: Node built-ins + global fetch + node:crypto only.
//
// Auth: Google service account via env vars (server-side only, never commit):
//   FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY
// We mint a short-lived OAuth2 access token from a self-signed RS256 JWT
// (scope: datastore) and cache it until shortly before expiry.
//
// Layout (Firestore REST API, database "(default)"):
//   parties/{code}            one document per party; field `state` holds the
//                             serialized party JSON, `updatedAt` a timestamp.
//                             Firestore documents are capped at 1 MiB, so a
//                             party state over ~900 KB is rejected with a
//                             clear user-facing error instead of a raw API error.
//   partyshare_files/{fileId} file metadata {chunks, size}; the bytes live in
//   partyshare_files/{fileId}__{i}  chunk documents (base64, ~600 KB raw each)
//                             so 3 MB uploads fit under the 1 MiB doc cap.
import crypto from 'node:crypto';

export const FIRESTORE_ENV_NAMES = [
  'FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY',
];

const PARTY_STATE_MAX_BYTES = 900 * 1024; // headroom under Firestore's 1 MiB doc cap
const FILE_CHUNK_RAW_BYTES = 600 * 1024; // -> ~800 KB base64, under the cap
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/datastore';

// Vercel/Netlify env UIs often store the PEM with literal "\n" sequences
// (and sometimes surrounding quotes). Normalize back to a real PEM.
export function normalizePrivateKey(raw) {
  let key = String(raw || '').trim();
  if ((key.startsWith('"') && key.endsWith('"')) ||
      (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1).trim();
  }
  return key.replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n').trim();
}

export function firestoreConfigFromEnv(env) {
  const e = env || {};
  const projectId = String(e.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = String(e.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = normalizePrivateKey(e.FIREBASE_PRIVATE_KEY);
  if (!projectId || !clientEmail || !privateKey) return null;
  return { projectId, clientEmail, privateKey };
}

function base64url(input) {
  return Buffer.from(input).toString('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function storeError(message, status) {
  const err = new Error(message);
  err.userMessage = message; // core surfaces this to the user (English)
  if (status) err.status = status;
  return err;
}

export function createFirestoreStore(config, options = {}) {
  const { projectId, clientEmail, privateKey } = config || {};
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('createFirestoreStore: projectId, clientEmail, privateKey required');
  }
  const fetchImpl = options.fetchImpl || globalThis.fetch;
  if (typeof fetchImpl !== 'function') throw new Error('createFirestoreStore: fetch unavailable');
  const now = options.now || (() => Date.now());
  const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;

  let cachedToken = null; // { value, expiresAtMs }
  let tokenPromise = null;

  async function mintToken() {
    const iat = Math.floor(now() / 1000);
    const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
    const claims = base64url(JSON.stringify({
      iss: clientEmail, sub: clientEmail, aud: TOKEN_URL,
      scope: SCOPE, iat, exp: iat + 3600,
    }));
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(`${header}.${claims}`);
    let signature;
    try {
      signature = signer.sign(privateKey);
    } catch {
      throw storeError('There is a database setup problem (Firebase private key). Please tell the admin.', 500);
    }
    const assertion = `${header}.${claims}.${base64url(signature)}`;
    const res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      }).toString(),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.access_token) {
      throw storeError('Could not sign in to the database (Firebase). Please tell the admin.', 500);
    }
    const ttlMs = (Number(data.expires_in) || 3600) * 1000;
    cachedToken = { value: data.access_token, expiresAtMs: now() + ttlMs };
    return cachedToken.value;
  }

  async function accessToken() {
    if (cachedToken && now() < cachedToken.expiresAtMs - 60000) return cachedToken.value;
    if (!tokenPromise) {
      tokenPromise = mintToken().finally(() => { tokenPromise = null; });
    }
    return tokenPromise;
  }

  // One Firestore REST call. Returns parsed JSON, or null on 404 when allowed.
  async function call(method, path, body, { allow404 = false } = {}) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await accessToken();
      const res = await fetchImpl(base + path, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (res.status === 401 && attempt === 0) {
        cachedToken = null; // stale/revoked token: mint a fresh one, retry once
        continue;
      }
      if (res.status === 404 && allow404) return null;
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        throw storeError('There was a database problem. Please try again.', 500);
      }
      return data;
    }
    throw storeError('There was a database problem. Please try again.', 500);
  }

  const docPath = (collection, id) => `/${collection}/${encodeURIComponent(id)}`;

  function parsePartyDoc(doc) {
    const state = doc && doc.fields && doc.fields.state &&
      doc.fields.state.stringValue;
    if (typeof state !== 'string') return null;
    try { return JSON.parse(state); } catch { return null; }
  }

  return {
    kind: 'firestore',

    async listParties() {
      const parties = [];
      let pageToken = '';
      do {
        const q = `?pageSize=300${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
        const data = await call('GET', `/parties${q}`);
        for (const doc of (data && data.documents) || []) {
          const party = parsePartyDoc(doc);
          if (party) parties.push(party);
        }
        pageToken = (data && data.nextPageToken) || '';
      } while (pageToken);
      return parties;
    },

    async getParty(code) {
      const doc = await call('GET', docPath('parties', code), undefined, { allow404: true });
      return doc ? parsePartyDoc(doc) : null;
    },

    async saveParty(party) {
      const state = JSON.stringify(party);
      if (Buffer.byteLength(state, 'utf8') > PARTY_STATE_MAX_BYTES) {
        throw storeError(
          'This party’s data has grown too large (database limit). Please start a new party.', 413);
      }
      const mask = 'updateMask.fieldPaths=state&updateMask.fieldPaths=updatedAt';
      await call('PATCH', `${docPath('parties', party.code)}?${mask}`, {
        fields: {
          state: { stringValue: state },
          updatedAt: { timestampValue: new Date(now()).toISOString() },
        },
      });
    },

    async deleteParty(code) {
      await call('DELETE', docPath('parties', code), undefined, { allow404: true });
    },

    async putFile(fileId, buffer) {
      const buf = Buffer.from(buffer);
      const chunks = Math.max(1, Math.ceil(buf.length / FILE_CHUNK_RAW_BYTES));
      for (let i = 0; i < chunks; i++) {
        const slice = buf.subarray(i * FILE_CHUNK_RAW_BYTES, (i + 1) * FILE_CHUNK_RAW_BYTES);
        await call('PATCH', docPath('partyshare_files', `${fileId}__${i}`), {
          fields: { data: { stringValue: slice.toString('base64') } },
        });
      }
      await call('PATCH', docPath('partyshare_files', fileId), {
        fields: {
          chunks: { integerValue: String(chunks) },
          size: { integerValue: String(buf.length) },
        },
      });
    },

    async getFile(fileId) {
      const meta = await call('GET', docPath('partyshare_files', fileId),
        undefined, { allow404: true });
      if (!meta || !meta.fields) return null;
      const chunks = Number(meta.fields.chunks && meta.fields.chunks.integerValue) || 0;
      if (!chunks) return null;
      const parts = [];
      for (let i = 0; i < chunks; i++) {
        const doc = await call('GET', docPath('partyshare_files', `${fileId}__${i}`),
          undefined, { allow404: true });
        const data = doc && doc.fields && doc.fields.data && doc.fields.data.stringValue;
        if (typeof data !== 'string') return null;
        parts.push(Buffer.from(data, 'base64'));
      }
      return Buffer.concat(parts);
    },

    async deleteFile(fileId) {
      const meta = await call('GET', docPath('partyshare_files', fileId),
        undefined, { allow404: true }).catch(() => null);
      const chunks = meta && meta.fields
        ? Number(meta.fields.chunks && meta.fields.chunks.integerValue) || 0 : 0;
      for (let i = 0; i < chunks; i++) {
        await call('DELETE', docPath('partyshare_files', `${fileId}__${i}`),
          undefined, { allow404: true }).catch(() => {});
      }
      await call('DELETE', docPath('partyshare_files', fileId),
        undefined, { allow404: true }).catch(() => {});
    },
  };
}

// Pick the store for an adapter: Firestore when all three env vars are set,
// otherwise the adapter's fallback (memory on serverless, disk locally).
// Logs only WHICH store is used — never any env value.
export function selectStore(env, fallbackStore) {
  const config = firestoreConfigFromEnv(env);
  const store = config ? createFirestoreStore(config) : fallbackStore;
  console.log(`[partyshare] store: ${store.kind}`);
  return store;
}
