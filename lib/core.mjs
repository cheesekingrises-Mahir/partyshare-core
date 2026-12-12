// PartyShare Core — shared logic used by local server, Netlify and Vercel.
// One feature only: 6-digit party code, max 6 members, live text/image/file sharing.
//
// Store interface (all async, so Firebase/Supabase can replace it later):
//   getParty(code) -> party|null, saveParty(party), deleteParty(code)
//   listParties() -> party[] (admin overview only)
//   putFile(fileId, Buffer), getFile(fileId) -> Buffer|null, deleteFile(fileId)
//
// Config (createCore options, all optional; adapters pass platform limits):
//   maxUploadBytes       per-file limit        (local 10 MB, serverless 3 MB)
//   maxPartyUploadBytes  per-party total bytes (local 100 MB, serverless 30 MB)
//   maxShares            per-party share cap   (200)
//   partyTtlMs           party lifetime        (24 h from creation)
//   guestIdleMs          idle-guest seat reclaim (30 min; host never reclaimed)
//   createLimitPerHour   party creations per IP per hour (10)
//   maxCodeBytes         per code-file limit (200 KB of UTF-8 text)
//   maxCodeFiles         code files per party (100)
//   maxCommentsPerFile   comments per code file (200)
//   adminPassword        owner-only admin overview password, from the
//                        ADMIN_PASSWORD env var (server-side only; unset =
//                        admin endpoint disabled). Never sent to frontend.
import crypto from 'node:crypto';

export const MAX_MEMBERS = 6;
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024; // local default; serverless passes 3 MB
export const SERVERLESS_MAX_UPLOAD_BYTES = 3 * 1024 * 1024;
export const BLOCKED_EXTENSIONS = [
  '.exe', '.sh', '.bat', '.msi', '.dll', '.com', '.scr',
  '.svg', '.ps1', '.html', '.htm', '.js', '.jar', '.apk',
];

export const MAX_CODE_BYTES = 200 * 1024;
// Code files are plain text snippets (never executed/rendered). Binary
// executables are blocked; text formats like .html/.js/.sh/.svg ARE allowed
// as code and are only ever served as text/plain attachment downloads.
export const BLOCKED_CODE_EXTENSIONS = [
  '.exe', '.dll', '.msi', '.com', '.scr', '.jar', '.apk', '.bin',
  '.so', '.dylib', '.class', '.deb', '.rpm', '.dmg', '.iso', '.img',
  '.o', '.obj', '.zip', '.rar', '.7z', '.gz', '.tar',
];
export const CODE_LANGUAGES = [
  'python', 'javascript', 'typescript', 'html', 'css', 'java', 'c', 'cpp',
  'csharp', 'php', 'ruby', 'go', 'rust', 'sql', 'bash', 'json', 'xml',
  'markdown', 'kotlin', 'swift', 'dart', 'r', 'perl', 'lua', 'haskell',
  'scala', 'text',
];
const EXT_LANGUAGE = {
  '.py': 'python', '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript',
  '.ts': 'typescript', '.tsx': 'typescript', '.jsx': 'javascript',
  '.html': 'html', '.htm': 'html', '.css': 'css', '.scss': 'css',
  '.java': 'java', '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.cc': 'cpp',
  '.cxx': 'cpp', '.hpp': 'cpp', '.cs': 'csharp', '.php': 'php',
  '.rb': 'ruby', '.go': 'go', '.rs': 'rust', '.sql': 'sql',
  '.sh': 'bash', '.bash': 'bash', '.zsh': 'bash', '.ps1': 'bash', '.bat': 'bash',
  '.json': 'json', '.xml': 'xml', '.svg': 'xml', '.md': 'markdown',
  '.kt': 'kotlin', '.kts': 'kotlin', '.swift': 'swift', '.dart': 'dart',
  '.r': 'r', '.pl': 'perl', '.lua': 'lua', '.hs': 'haskell',
  '.scala': 'scala', '.txt': 'text', '.yml': 'text', '.yaml': 'text',
  '.toml': 'text', '.ini': 'text', '.env': 'text',
};
export function languageForFilename(filename) {
  return EXT_LANGUAGE[extensionOf(filename || '')] || 'text';
}

export const DEFAULT_CONFIG = {
  maxUploadBytes: MAX_UPLOAD_BYTES,
  maxPartyUploadBytes: 100 * 1024 * 1024,
  maxShares: 200,
  partyTtlMs: 24 * 60 * 60 * 1000,
  guestIdleMs: 30 * 60 * 1000,
  createLimitPerHour: 10,
  maxCodeBytes: MAX_CODE_BYTES,
  maxCodeFiles: 100,
  maxCommentsPerFile: 200,
};

const JOIN_FAIL_LIMIT = 20; // failed joins per IP per window (wrong codes only)
const JOIN_FAIL_WINDOW_MS = 10 * 60 * 1000;
const CREATE_WINDOW_MS = 60 * 60 * 1000;

// Content-Type is derived from this extension allowlist, never trusted from
// the client where the extension is known. Inline preview only for these.
const EXT_MIME = {
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.gif': 'image/gif', '.webp': 'image/webp', '.bmp': 'image/bmp',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8', '.csv': 'text/csv; charset=utf-8',
  '.json': 'application/json', '.zip': 'application/zip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
};
const PREVIEW_IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];
// Client-supplied MIME (unknown extension only) must match this and not be
// an active-content type. CRLF / garbage never matches -> 400.
const MIME_PATTERN = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;
const DANGEROUS_MIMES = new Set([
  'text/html', 'application/xhtml+xml', 'image/svg+xml',
  'text/javascript', 'application/javascript', 'application/x-javascript',
]);
const BASE64_PATTERN = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function json(status, obj) {
  return {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    body: JSON.stringify(obj),
  };
}
function fail(status, message) {
  return json(status, { ok: false, error: message });
}
function cleanName(v) {
  return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 40) : '';
}
function cleanEmail(v) {
  return typeof v === 'string' ? v.trim().toLowerCase().slice(0, 120) : '';
}
function isEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}
// Normalize Bangla digits ০-৯ -> 0-9 (and drop spaces/hyphens people type).
export function normalizeCode(v) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return String(v)
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/[\s-]/g, '')
    .trim();
}
function cleanCode(v) {
  return normalizeCode(v);
}
function safeFilename(v) {
  if (typeof v !== 'string') return '';
  // basename only, no path separators / control chars; keep Bangla names intact
  const base = v.split(/[\\/]/).pop()
    .replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '').trim();
  if (base === '.' || base === '..') return '';
  return base.slice(0, 180);
}
function extensionOf(filename) {
  const i = filename.lastIndexOf('.');
  return i >= 0 ? filename.slice(i).toLowerCase() : '';
}
function newToken() {
  return crypto.randomBytes(24).toString('hex');
}
function newId() {
  return crypto.randomUUID();
}
export function formatMB(bytes) {
  const mb = bytes / (1024 * 1024);
  return (Number.isInteger(mb) ? String(mb) : mb.toFixed(1)) + ' MB';
}
function positiveNumber(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

// Build core config from environment variables, with platform caps applied
// last (e.g. serverless upload limit can be lowered via env, never raised
// past what the platform body-size ceiling can actually carry).
export function configFromEnv(env, caps = {}) {
  const e = env || {};
  const cfg = {};
  if (e.MAX_UPLOAD_BYTES) cfg.maxUploadBytes = positiveNumber(e.MAX_UPLOAD_BYTES, undefined);
  else if (e.MAX_UPLOAD_MB) cfg.maxUploadBytes = positiveNumber(e.MAX_UPLOAD_MB, 0) * 1024 * 1024 || undefined;
  if (e.MAX_PARTY_UPLOAD_BYTES) cfg.maxPartyUploadBytes = positiveNumber(e.MAX_PARTY_UPLOAD_BYTES, undefined);
  else if (e.MAX_PARTY_UPLOAD_MB) cfg.maxPartyUploadBytes = positiveNumber(e.MAX_PARTY_UPLOAD_MB, 0) * 1024 * 1024 || undefined;
  if (e.MAX_SHARES) cfg.maxShares = positiveNumber(e.MAX_SHARES, undefined);
  if (e.PARTY_TTL_MS) cfg.partyTtlMs = positiveNumber(e.PARTY_TTL_MS, undefined);
  else if (e.PARTY_TTL_HOURS) cfg.partyTtlMs = positiveNumber(e.PARTY_TTL_HOURS, 0) * 3600 * 1000 || undefined;
  if (e.GUEST_IDLE_MS) cfg.guestIdleMs = positiveNumber(e.GUEST_IDLE_MS, undefined);
  else if (e.GUEST_IDLE_MINUTES) cfg.guestIdleMs = positiveNumber(e.GUEST_IDLE_MINUTES, 0) * 60 * 1000 || undefined;
  if (e.CREATE_LIMIT_PER_HOUR) cfg.createLimitPerHour = positiveNumber(e.CREATE_LIMIT_PER_HOUR, undefined);
  if (e.MAX_CODE_BYTES) cfg.maxCodeBytes = positiveNumber(e.MAX_CODE_BYTES, undefined);
  else if (e.MAX_CODE_KB) cfg.maxCodeBytes = positiveNumber(e.MAX_CODE_KB, 0) * 1024 || undefined;
  if (e.MAX_CODE_FILES) cfg.maxCodeFiles = positiveNumber(e.MAX_CODE_FILES, undefined);
  if (e.MAX_COMMENTS_PER_FILE) cfg.maxCommentsPerFile = positiveNumber(e.MAX_COMMENTS_PER_FILE, undefined);
  if (typeof e.ADMIN_PASSWORD === 'string' && e.ADMIN_PASSWORD) cfg.adminPassword = e.ADMIN_PASSWORD;
  for (const k of Object.keys(cfg)) if (cfg[k] === undefined) delete cfg[k];
  // Caps: env may lower a limit, never raise it past the platform ceiling.
  if (caps.maxUploadBytes) {
    cfg.maxUploadBytes = Math.min(cfg.maxUploadBytes || caps.maxUploadBytes, caps.maxUploadBytes);
  }
  if (caps.maxPartyUploadBytes) {
    cfg.maxPartyUploadBytes = Math.min(
      cfg.maxPartyUploadBytes || caps.maxPartyUploadBytes, caps.maxPartyUploadBytes);
  }
  return cfg;
}

export function createCore(options = {}) {
  const { store } = options;
  if (!store) throw new Error('createCore: store is required');
  const cfg = {
    maxUploadBytes: positiveNumber(options.maxUploadBytes, DEFAULT_CONFIG.maxUploadBytes),
    maxPartyUploadBytes: positiveNumber(options.maxPartyUploadBytes, DEFAULT_CONFIG.maxPartyUploadBytes),
    maxShares: Math.floor(positiveNumber(options.maxShares, DEFAULT_CONFIG.maxShares)),
    partyTtlMs: positiveNumber(options.partyTtlMs, DEFAULT_CONFIG.partyTtlMs),
    guestIdleMs: positiveNumber(options.guestIdleMs, DEFAULT_CONFIG.guestIdleMs),
    createLimitPerHour: Math.floor(positiveNumber(options.createLimitPerHour, DEFAULT_CONFIG.createLimitPerHour)),
    maxCodeBytes: Math.floor(positiveNumber(options.maxCodeBytes, DEFAULT_CONFIG.maxCodeBytes)),
    maxCodeFiles: Math.floor(positiveNumber(options.maxCodeFiles, DEFAULT_CONFIG.maxCodeFiles)),
    maxCommentsPerFile: Math.floor(positiveNumber(options.maxCommentsPerFile, DEFAULT_CONFIG.maxCommentsPerFile)),
  };
  const adminPassword = typeof options.adminPassword === 'string' ? options.adminPassword : '';
  const adminFails = new Map(); // ip -> [timestamps of FAILED admin attempts]
  const joinFails = new Map(); // ip -> [timestamps of FAILED joins]
  const creates = new Map(); // ip -> [timestamps of successful creations]

  function publicConfig() {
    return {
      maxMembers: MAX_MEMBERS,
      maxUploadBytes: cfg.maxUploadBytes,
      maxUploadLabel: formatMB(cfg.maxUploadBytes),
      maxPartyUploadBytes: cfg.maxPartyUploadBytes,
      maxShares: cfg.maxShares,
      partyTtlMs: cfg.partyTtlMs,
      guestIdleMs: cfg.guestIdleMs,
      maxCodeBytes: cfg.maxCodeBytes,
      maxCodeLabel: Math.round(cfg.maxCodeBytes / 1024) + ' KB',
      maxCodeFiles: cfg.maxCodeFiles,
      maxCommentsPerFile: cfg.maxCommentsPerFile,
      codeLanguages: CODE_LANGUAGES,
    };
  }
  // Code-file metadata for polling state: NO code body (keeps 2s polls
  // light); comments ride along so an open viewer updates live.
  function publicCodeFile(f, withContent) {
    const out = {
      id: f.id, filename: f.filename, displayName: f.displayName || f.filename,
      language: f.language, size: f.size,
      senderId: f.senderId, senderName: f.senderName, createdAt: f.createdAt,
      commentCount: (f.comments || []).length,
      comments: (f.comments || []).map((c) => ({
        id: c.id, text: c.text, senderId: c.senderId,
        senderName: c.senderName, createdAt: c.createdAt,
      })),
    };
    if (withContent) out.content = f.content;
    return out;
  }
  function partyExpiresAt(party) {
    if (party.expiresAt) return party.expiresAt;
    const created = Date.parse(party.createdAt || '');
    return Number.isFinite(created) ? new Date(created + cfg.partyTtlMs).toISOString() : null;
  }
  function publicParty(party) {
    return {
      code: party.code,
      createdAt: party.createdAt,
      expiresAt: partyExpiresAt(party),
      maxMembers: MAX_MEMBERS,
      maxUploadBytes: cfg.maxUploadBytes,
      memberCount: party.members.length,
      members: party.members.map((m) => ({
        id: m.id, name: m.name, isHost: !!m.isHost, joinedAt: m.joinedAt,
      })),
      shares: party.shares.map((s) => ({
        id: s.id, type: s.type, text: s.text || null,
        filename: s.filename || null, mime: s.mime || null,
        size: s.size || null, senderId: s.senderId,
        senderName: s.senderName, createdAt: s.createdAt,
        codeId: s.codeId || null, language: s.language || null,
        displayName: s.displayName || null,
      })),
      codeFiles: (party.codeFiles || []).map((f) => publicCodeFile(f, false)),
    };
  }

  // Timing-safe password check: compare SHA-256 digests so neither length
  // nor prefix leaks through timing.
  function adminPasswordMatches(given) {
    if (!adminPassword || typeof given !== 'string' || !given) return false;
    const a = crypto.createHash('sha256').update(given, 'utf8').digest();
    const b = crypto.createHash('sha256').update(adminPassword, 'utf8').digest();
    return crypto.timingSafeEqual(a, b);
  }
  const ADMIN_FAIL_LIMIT = 10;
  const ADMIN_FAIL_WINDOW_MS = 10 * 60 * 1000;

  function windowed(map, ip, windowMs) {
    const now = Date.now();
    const arr = (map.get(ip) || []).filter((t) => now - t < windowMs);
    map.set(ip, arr);
    return arr;
  }
  function joinRateLimited(ip) {
    return windowed(joinFails, ip, JOIN_FAIL_WINDOW_MS).length >= JOIN_FAIL_LIMIT;
  }
  function recordJoinFail(ip) {
    const arr = joinFails.get(ip) || [];
    arr.push(Date.now());
    joinFails.set(ip, arr);
  }
  function createRateLimited(ip) {
    return windowed(creates, ip, CREATE_WINDOW_MS).length >= cfg.createLimitPerHour;
  }
  function recordCreate(ip) {
    const arr = creates.get(ip) || [];
    arr.push(Date.now());
    creates.set(ip, arr);
  }

  async function deletePartyAndFiles(party) {
    for (const s of party.shares || []) {
      if (s.fileId) { try { await store.deleteFile(s.fileId); } catch {} }
    }
    await store.deleteParty(party.code);
  }

  // Load a party applying lifetime rules:
  //  - expired (past partyTtlMs from creation) -> deleted, { expired: true }
  //  - guests idle longer than guestIdleMs lose their seat (host never does)
  async function loadParty(code) {
    const party = await store.getParty(code);
    if (!party) return { party: null };
    const expiresAt = partyExpiresAt(party);
    if (expiresAt && Date.now() >= Date.parse(expiresAt)) {
      await deletePartyAndFiles(party);
      return { party: null, expired: true };
    }
    const now = Date.now();
    const before = party.members.length;
    party.members = party.members.filter((m) => {
      if (m.isHost) return true;
      const seen = Date.parse(m.lastSeen || m.joinedAt || '');
      return !Number.isFinite(seen) || now - seen <= cfg.guestIdleMs;
    });
    if (party.members.length !== before) await store.saveParty(party);
    return { party };
  }

  async function authMember(code, token) {
    if (!/^\d{6}$/.test(code || '')) return { error: fail(400, 'সঠিক ৬-সংখ্যার পার্টি কোড দিন।') };
    const { party, expired } = await loadParty(code);
    if (!party) {
      return {
        error: fail(404, expired
          ? 'এই পার্টির মেয়াদ শেষ হয়ে গেছে। নতুন পার্টি খুলে নতুন কোড নিন।'
          : 'এই কোডের কোনো পার্টি পাওয়া যায়নি। পার্টি শেষ হয়ে গেছে বা কোড ভুল।'),
      };
    }
    if (!token) return { error: fail(401, 'লগইন সেশন পাওয়া যায়নি। আবার জয়েন করুন।') };
    const member = party.members.find((m) => m.token === token);
    if (!member) {
      return { error: fail(401, 'আপনি এই পার্টির সদস্য নন, বা নিষ্ক্রিয়তার কারণে আসনটি খালি করা হয়েছে। আবার জয়েন করুন।') };
    }
    return { party, member };
  }

  // Heartbeat: state polling refreshes lastSeen (throttled so the disk
  // store is not rewritten on every 2s poll).
  async function touchMember(party, member) {
    const now = Date.now();
    const seen = Date.parse(member.lastSeen || '');
    const throttle = Math.min(15000, cfg.guestIdleMs / 4);
    if (!Number.isFinite(seen) || now - seen >= throttle) {
      member.lastSeen = new Date(now).toISOString();
      await store.saveParty(party);
    }
  }

  function sharesCapHit(party) {
    return party.shares.length >= cfg.maxShares;
  }
  const sharesCapError = () => fail(403,
    `এই পার্টিতে শেয়ারের সীমা পূর্ণ হয়ে গেছে (সর্বোচ্চ ${cfg.maxShares}টি)। নতুন পার্টি খুলুন।`);

  // Serialize all requests: two phones joining/uploading/polling at the same
  // moment must not overwrite each other's party state, break the 6-seat
  // cap, or race the heartbeat/expiry cleanup. Responses are fully buffered
  // (no streaming), so holding the queue per request is brief.
  let queue = Promise.resolve();
  function handle(method, pathname, query, headers, bodyBuffer, ip = 'unknown') {
    const run = queue.then(() => handleInner(method, pathname, query, headers, bodyBuffer, ip));
    queue = run.catch(() => {});
    return run;
  }

  // handleInner(...) -> { status, headers, body: string|Buffer }
  async function handleInner(method, pathname, query, headers, bodyBuffer, ip = 'unknown') {
    const q = query || {};
    const h = headers || {};
    const token =
      (typeof h['x-token'] === 'string' && h['x-token']) ||
      (typeof h.authorization === 'string' && h.authorization.startsWith('Bearer ')
        ? h.authorization.slice(7) : '') ||
      (typeof q.token === 'string' ? q.token : '');

    let body = {};
    if (bodyBuffer && bodyBuffer.length) {
      try { body = JSON.parse(bodyBuffer.toString('utf8')); }
      catch { return fail(400, 'ভুল ডেটা পাঠানো হয়েছে।'); }
      if (!body || typeof body !== 'object') body = {};
    }

    try {
      // ---- Public config (real platform limits for the UI labels) ----
      if (method === 'GET' && pathname === '/api/config') {
        return json(200, { ok: true, config: publicConfig() });
      }

      // ---- Admin overview (owner only) ----
      // Password comes from ADMIN_PASSWORD env (server-side only) and is
      // sent per-request in the x-admin-password header; it is never in
      // frontend code or the repo. Unset env = endpoint disabled (503).
      if (method === 'GET' && pathname === '/api/admin/overview') {
        if (!adminPassword) {
          return fail(503, 'অ্যাডমিন প্যানেল চালু নেই। সার্ভারে ADMIN_PASSWORD সেট করুন।');
        }
        if (windowed(adminFails, ip, ADMIN_FAIL_WINDOW_MS).length >= ADMIN_FAIL_LIMIT) {
          return fail(429, 'অনেকবার ভুল অ্যাডমিন পাসওয়ার্ড দেওয়া হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।');
        }
        if (!adminPasswordMatches(h['x-admin-password'])) {
          const arr = adminFails.get(ip) || [];
          arr.push(Date.now());
          adminFails.set(ip, arr);
          return fail(401, 'অ্যাডমিন পাসওয়ার্ড ভুল।');
        }
        const all = typeof store.listParties === 'function'
          ? await store.listParties() : [];
        const now = Date.now();
        const parties = [];
        const activity = [];
        for (const raw of all) {
          const { party } = await loadParty(raw.code); // expiry + idle-seat rules
          if (!party) continue;
          parties.push({
            code: party.code,
            createdAt: party.createdAt,
            expiresAt: partyExpiresAt(party),
            memberCount: party.members.length,
            maxMembers: MAX_MEMBERS,
            shareCount: (party.shares || []).length,
            codeFileCount: (party.codeFiles || []).length,
            members: party.members.map((m) => ({
              name: m.name,
              email: m.email || null,
              role: m.isHost ? 'host' : 'guest',
              joinedAt: m.joinedAt,
              lastSeen: m.lastSeen || m.joinedAt,
              online: now - Date.parse(m.lastSeen || m.joinedAt || 0) <= 45000,
            })),
          });
          for (const m of party.members) {
            activity.push({
              type: 'join', partyCode: party.code, senderName: m.name,
              label: m.isHost ? 'পার্টি খুলেছেন (হোস্ট)' : 'জয়েন করেছেন',
              createdAt: m.joinedAt,
            });
          }
          for (const sh of party.shares || []) {
            activity.push({
              type: sh.type, partyCode: party.code, senderName: sh.senderName,
              label: sh.type === 'text'
                ? String(sh.text || '').slice(0, 80)
                : (sh.displayName || sh.filename || sh.type),
              createdAt: sh.createdAt,
            });
          }
          for (const f of party.codeFiles || []) {
            for (const c of f.comments || []) {
              activity.push({
                type: 'comment', partyCode: party.code, senderName: c.senderName,
                label: (f.displayName || f.filename) + ': ' + String(c.text || '').slice(0, 80),
                createdAt: c.createdAt,
              });
            }
          }
        }
        parties.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        activity.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
        return json(200, {
          ok: true,
          generatedAt: new Date(now).toISOString(),
          totals: {
            parties: parties.length,
            members: parties.reduce((n, p) => n + p.memberCount, 0),
            online: parties.reduce(
              (n, p) => n + p.members.filter((m) => m.online).length, 0),
            shares: parties.reduce((n, p) => n + p.shareCount, 0),
          },
          parties,
          recentActivity: activity.slice(0, 50),
        });
      }

      // ---- Create party (host) ----
      if (method === 'POST' && pathname === '/api/party/create') {
        const name = cleanName(body.name);
        const email = cleanEmail(body.email);
        if (!name) return fail(400, 'আপনার নাম লিখুন।');
        if (!isEmail(email)) return fail(400, 'সঠিক ইমেইল লিখুন।');
        if (createRateLimited(ip)) {
          return fail(429, 'এক ঘণ্টায় অনেকগুলো পার্টি খোলা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।');
        }
        let code = '';
        for (let i = 0; i < 50; i++) {
          code = String(crypto.randomInt(100000, 1000000));
          if (!(await store.getParty(code))) break;
          code = '';
        }
        if (!code) return fail(500, 'কোড তৈরি করা যায়নি, আবার চেষ্টা করুন।');
        const nowIso = new Date().toISOString();
        const member = {
          id: newId(), name, email, isHost: true,
          token: newToken(), joinedAt: nowIso, lastSeen: nowIso,
        };
        const party = {
          code, createdAt: nowIso,
          expiresAt: new Date(Date.now() + cfg.partyTtlMs).toISOString(),
          members: [member], shares: [], codeFiles: [],
        };
        await store.saveParty(party);
        recordCreate(ip);
        return json(201, {
          ok: true, code, token: member.token, memberId: member.id,
          name: member.name, isHost: true, party: publicParty(party),
          config: publicConfig(),
        });
      }

      // ---- Join party (guest) ----
      // Rate limit counts FAILED joins only. A correct code for a party with
      // a free seat always joins, even if this IP (e.g. shared NAT) has many
      // recent failures; wrong-code guessing stays limited (429).
      if (method === 'POST' && pathname === '/api/party/join') {
        const code = cleanCode(body.code);
        const name = cleanName(body.name);
        if (!/^\d{6}$/.test(code)) {
          if (joinRateLimited(ip)) {
            return fail(429, 'অনেকবার ভুল চেষ্টা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।');
          }
          recordJoinFail(ip);
          return fail(400, 'সঠিক ৬-সংখ্যার পার্টি কোড দিন।');
        }
        if (!name) return fail(400, 'আপনার নাম লিখুন।');
        const { party, expired } = await loadParty(code);
        if (!party) {
          if (expired) {
            return fail(404, 'এই পার্টির মেয়াদ শেষ হয়ে গেছে। হোস্টকে নতুন পার্টি খুলতে বলুন।');
          }
          if (joinRateLimited(ip)) {
            return fail(429, 'অনেকবার ভুল চেষ্টা হয়েছে। কিছুক্ষণ পরে আবার চেষ্টা করুন।');
          }
          recordJoinFail(ip);
          return fail(404, 'এই কোডের কোনো পার্টি পাওয়া যায়নি। কোডটা আবার যাচাই করুন।');
        }
        if (party.members.length >= MAX_MEMBERS) {
          return fail(403, 'দুঃখিত, এই পার্টি পূর্ণ হয়ে গেছে (৬/৬ জন)। ফ্রি পার্টিতে সর্বোচ্চ ৬ জন থাকতে পারে। বেশি সদস্যের সুবিধা পরে পেমেন্টসহ আসবে।');
        }
        const nowIso = new Date().toISOString();
        const member = {
          id: newId(), name, email: null, isHost: false,
          token: newToken(), joinedAt: nowIso, lastSeen: nowIso,
        };
        party.members.push(member);
        await store.saveParty(party);
        return json(200, {
          ok: true, code, token: member.token, memberId: member.id,
          name: member.name, isHost: false, party: publicParty(party),
          config: publicConfig(),
        });
      }

      // ---- State (polling; also the member heartbeat) ----
      if (method === 'GET' && pathname === '/api/party/state') {
        const code = cleanCode(q.code || body.code);
        const auth = await authMember(code, token);
        if (auth.error) return auth.error;
        await touchMember(auth.party, auth.member);
        return json(200, {
          ok: true, party: publicParty(auth.party), me: auth.member.id,
          config: publicConfig(),
        });
      }

      // ---- Share text ----
      if (method === 'POST' && pathname === '/api/party/message') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) return fail(400, 'কিছু লিখুন, তারপর পাঠান।');
        if (text.length > 5000) return fail(400, 'লেখা অনেক বড় (সর্বোচ্চ ৫০০০ অক্ষর)।');
        if (sharesCapHit(auth.party)) return sharesCapError();
        const share = {
          id: newId(), type: 'text', text,
          senderId: auth.member.id, senderName: auth.member.name,
          createdAt: new Date().toISOString(),
        };
        auth.party.shares.push(share);
        auth.member.lastSeen = new Date().toISOString();
        await store.saveParty(auth.party);
        return json(201, { ok: true, share: publicParty(auth.party).shares.at(-1) });
      }

      // ---- Upload image/file (JSON base64; same path local + serverless) ----
      if (method === 'POST' && pathname === '/api/party/upload') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        const filename = safeFilename(body.filename);
        if (!filename) return fail(400, 'ফাইলের নাম পাওয়া যায়নি।');
        const ext = extensionOf(filename);
        if (BLOCKED_EXTENSIONS.includes(ext)) {
          return fail(400, `নিরাপত্তার জন্য ${ext} ফাইল শেয়ার করা যাবে না।`);
        }
        // MIME: reject CRLF/garbage outright; derive the stored type from
        // the extension allowlist instead of trusting the client.
        let clientMime = '';
        if (body.mime !== undefined && body.mime !== null && body.mime !== '') {
          if (typeof body.mime !== 'string' || !MIME_PATTERN.test(body.mime.trim())) {
            return fail(400, 'ফাইলের টাইপ (MIME) সঠিক নয়।');
          }
          clientMime = body.mime.trim().toLowerCase();
        }
        const mime = EXT_MIME[ext] ||
          (clientMime && !DANGEROUS_MIMES.has(clientMime) ? clientMime : 'application/octet-stream');
        if (typeof body.dataBase64 !== 'string' || !body.dataBase64) {
          return fail(400, 'ফাইলের ডেটা পাওয়া যায়নি।');
        }
        // Strict base64: canonical alphabet/padding only, no whitespace.
        if (!BASE64_PATTERN.test(body.dataBase64)) {
          return fail(400, 'ফাইলের ডেটা সঠিক নয় (base64)।');
        }
        const buffer = Buffer.from(body.dataBase64, 'base64');
        if (buffer.toString('base64') !== body.dataBase64) {
          return fail(400, 'ফাইলের ডেটা সঠিক নয় (base64)।');
        }
        if (!buffer.length) return fail(400, 'ফাইলটি খালি।');
        if (buffer.length > cfg.maxUploadBytes) {
          return fail(413, `ফাইল অনেক বড়। সর্বোচ্চ ${formatMB(cfg.maxUploadBytes)} পর্যন্ত শেয়ার করা যাবে।`);
        }
        if (sharesCapHit(auth.party)) return sharesCapError();
        const partyBytes = auth.party.shares.reduce((sum, s) => sum + (s.size || 0), 0);
        if (partyBytes + buffer.length > cfg.maxPartyUploadBytes) {
          return fail(413, `এই পার্টির মোট ফাইলের সীমা পূর্ণ হয়ে গেছে (সর্বোচ্চ ${formatMB(cfg.maxPartyUploadBytes)})। নতুন পার্টি খুলুন।`);
        }
        const isImage = PREVIEW_IMAGE_EXTS.includes(ext);
        const share = {
          id: newId(), type: isImage ? 'image' : 'file',
          filename, mime, size: buffer.length, fileId: newId(),
          senderId: auth.member.id, senderName: auth.member.name,
          createdAt: new Date().toISOString(),
        };
        await store.putFile(share.fileId, buffer);
        auth.party.shares.push(share);
        auth.member.lastSeen = new Date().toISOString();
        await store.saveParty(auth.party);
        return json(201, { ok: true, share: publicParty(auth.party).shares.at(-1) });
      }

      // ---- Download / preview ----
      if (method === 'GET' && pathname === '/api/party/download') {
        const auth = await authMember(cleanCode(q.code), token);
        if (auth.error) return auth.error;
        const share = auth.party.shares.find((s) => s.id === q.shareId);
        if (!share || !share.fileId) return fail(404, 'ফাইলটি পাওয়া যায়নি।');
        const buffer = await store.getFile(share.fileId);
        if (!buffer) return fail(404, 'ফাইলের ডেটা পাওয়া যায়নি।');
        const ext = extensionOf(share.filename || '');
        // Re-derive type at serve time too (legacy shares included): blocked
        // or unknown active types are forced to a safe attachment download.
        const serveMime = BLOCKED_EXTENSIONS.includes(ext)
          ? 'application/octet-stream'
          : (EXT_MIME[ext] ||
            (share.mime && MIME_PATTERN.test(share.mime) && !DANGEROUS_MIMES.has(share.mime)
              ? share.mime : 'application/octet-stream'));
        const inline = q.inline === '1' && share.type === 'image' &&
          PREVIEW_IMAGE_EXTS.includes(ext);
        const encoded = encodeURIComponent(share.filename);
        return {
          status: 200,
          headers: {
            'content-type': serveMime,
            'content-length': String(buffer.length),
            'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encoded}`,
            'x-content-type-options': 'nosniff',
            'content-security-policy': 'sandbox',
            'cache-control': 'private, no-store',
          },
          body: buffer,
        };
      }

      // ---- Code files: create / list / get / download ----
      // Snippets are stored as plain text inside the party record (same
      // store adapter, so disk persistence + serverless memory both work,
      // and party end/expiry deletes them with the party). A chat share of
      // type 'code' is added so the snippet also appears as a card in the
      // feed. Duplicate filenames never overwrite: each gets its own id
      // and a display suffix like "main (2).py".
      if (method === 'POST' && pathname === '/api/party/code') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        const filename = safeFilename(body.filename);
        if (!filename) return fail(400, 'কোড ফাইলের নাম লিখুন (যেমন: main.py)।');
        const ext = extensionOf(filename);
        if (BLOCKED_CODE_EXTENSIONS.includes(ext)) {
          return fail(400, `নিরাপত্তার জন্য ${ext} কোড ফাইল হিসেবে শেয়ার করা যাবে না।`);
        }
        const content = typeof body.content === 'string' ? body.content
          : (typeof body.codeText === 'string' ? body.codeText : '');
        if (!content.trim()) return fail(400, 'কোড খালি — কিছু কোড লিখুন বা পেস্ট করুন।');
        if (content.includes('\u0000')) return fail(400, 'কোডে অবৈধ অক্ষর আছে।');
        const size = Buffer.byteLength(content, 'utf8');
        if (size > cfg.maxCodeBytes) {
          return fail(413, `কোড অনেক বড়। সর্বোচ্চ ${Math.round(cfg.maxCodeBytes / 1024)} KB পর্যন্ত শেয়ার করা যাবে।`);
        }
        let language = typeof body.language === 'string'
          ? body.language.trim().toLowerCase() : '';
        if (!language || language === 'auto') language = languageForFilename(filename);
        if (!CODE_LANGUAGES.includes(language)) {
          return fail(400, 'এই ভাষা (language) সমর্থিত নয়। তালিকা থেকে বেছে নিন বা Auto রাখুন।');
        }
        if (!Array.isArray(auth.party.codeFiles)) auth.party.codeFiles = [];
        if (auth.party.codeFiles.length >= cfg.maxCodeFiles) {
          return fail(403, `এই পার্টিতে কোড ফাইলের সীমা পূর্ণ হয়ে গেছে (সর্বোচ্চ ${cfg.maxCodeFiles}টি)। নতুন পার্টি খুলুন।`);
        }
        if (sharesCapHit(auth.party)) return sharesCapError();
        const dupCount = auth.party.codeFiles.filter(
          (f) => f.filename.toLowerCase() === filename.toLowerCase()).length;
        // Display name must be unique party-wide, not just per filename:
        // sharing "x (2).py" by hand, then "x.py" twice, must not produce
        // two different files both shown as "x (2).py" (QA 2026-12-13).
        const takenDisplay = new Set(auth.party.codeFiles.map(
          (f) => (f.displayName || f.filename).toLowerCase()));
        let displayName = filename;
        if (dupCount > 0 || takenDisplay.has(displayName.toLowerCase())) {
          const dot = filename.lastIndexOf('.');
          const stem = dot > 0 ? filename.slice(0, dot) : filename;
          const extPart = dot > 0 ? filename.slice(dot) : '';
          let n = Math.max(2, dupCount + 1);
          displayName = `${stem} (${n})${extPart}`;
          while (takenDisplay.has(displayName.toLowerCase())) {
            n++;
            displayName = `${stem} (${n})${extPart}`;
          }
        }
        const nowIso = new Date().toISOString();
        const codeFile = {
          id: newId(), filename, displayName, language, content, size,
          senderId: auth.member.id, senderName: auth.member.name,
          createdAt: nowIso, comments: [],
        };
        auth.party.codeFiles.push(codeFile);
        auth.party.shares.push({
          id: newId(), type: 'code', codeId: codeFile.id,
          filename, displayName, language, size: null,
          senderId: auth.member.id, senderName: auth.member.name,
          createdAt: nowIso,
        });
        auth.member.lastSeen = nowIso;
        await store.saveParty(auth.party);
        return json(201, { ok: true, codeFile: publicCodeFile(codeFile, true) });
      }

      if (method === 'GET' && pathname === '/api/party/code/list') {
        const auth = await authMember(cleanCode(q.code), token);
        if (auth.error) return auth.error;
        return json(200, {
          ok: true,
          codeFiles: (auth.party.codeFiles || []).map((f) => publicCodeFile(f, false)),
        });
      }

      if (method === 'GET' && (pathname === '/api/party/code/get' ||
          pathname === '/api/party/code/download')) {
        const auth = await authMember(cleanCode(q.code), token);
        if (auth.error) return auth.error;
        const codeId = q.codeId || q.fileId || q.id || '';
        const f = (auth.party.codeFiles || []).find((x) => x.id === codeId);
        if (!f) return fail(404, 'কোড ফাইলটি পাওয়া যায়নি।');
        if (pathname.endsWith('/download')) {
          // Always text/plain attachment — .html/.js code is never rendered.
          const buf = Buffer.from(f.content, 'utf8');
          return {
            status: 200,
            headers: {
              'content-type': 'text/plain; charset=utf-8',
              'content-length': String(buf.length),
              // displayName, so duplicate shares download as distinct
              // files ("main.py", "main (2).py") instead of overwriting.
              'content-disposition': `attachment; filename*=UTF-8''${encodeURIComponent(f.displayName || f.filename)}`,
              'x-content-type-options': 'nosniff',
              'content-security-policy': 'sandbox',
              'cache-control': 'private, no-store',
            },
            body: buf,
          };
        }
        return json(200, { ok: true, codeFile: publicCodeFile(f, true) });
      }

      // ---- Code comments / debug thread (per code file) ----
      if (method === 'POST' && pathname === '/api/party/code/comment') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        const codeId = body.codeId || body.fileId || q.codeId || '';
        const f = (auth.party.codeFiles || []).find((x) => x.id === codeId);
        if (!f) return fail(404, 'কোড ফাইলটি পাওয়া যায়নি।');
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) return fail(400, 'কমেন্টে কিছু লিখুন।');
        if (text.length > 2000) return fail(400, 'কমেন্ট অনেক বড় (সর্বোচ্চ ২০০০ অক্ষর)।');
        if (!Array.isArray(f.comments)) f.comments = [];
        if (f.comments.length >= cfg.maxCommentsPerFile) {
          return fail(403, `এই কোড ফাইলে কমেন্টের সীমা পূর্ণ হয়ে গেছে (সর্বোচ্চ ${cfg.maxCommentsPerFile}টি)।`);
        }
        const comment = {
          id: newId(), text,
          senderId: auth.member.id, senderName: auth.member.name,
          createdAt: new Date().toISOString(),
        };
        f.comments.push(comment);
        auth.member.lastSeen = comment.createdAt;
        await store.saveParty(auth.party);
        return json(201, { ok: true, comment, codeId: f.id, commentCount: f.comments.length });
      }

      if (method === 'GET' && pathname === '/api/party/code/comments') {
        const auth = await authMember(cleanCode(q.code), token);
        if (auth.error) return auth.error;
        const codeId = q.codeId || q.fileId || q.id || '';
        const f = (auth.party.codeFiles || []).find((x) => x.id === codeId);
        if (!f) return fail(404, 'কোড ফাইলটি পাওয়া যায়নি।');
        return json(200, {
          ok: true, codeId: f.id,
          comments: publicCodeFile(f, false).comments,
        });
      }

      // ---- Leave (guest) ----
      if (method === 'POST' && pathname === '/api/party/leave') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        if (auth.member.isHost) {
          return fail(400, 'আপনি হোস্ট। পার্টি ছাড়তে হলে "পার্টি শেষ করুন" ব্যবহার করুন।');
        }
        auth.party.members = auth.party.members.filter((m) => m.id !== auth.member.id);
        await store.saveParty(auth.party);
        return json(200, { ok: true, left: true });
      }

      // ---- End party (host only) ----
      if (method === 'POST' && pathname === '/api/party/end') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        if (!auth.member.isHost) return fail(403, 'শুধু হোস্ট পার্টি শেষ করতে পারবেন।');
        await deletePartyAndFiles(auth.party);
        return json(200, { ok: true, ended: true });
      }

      if (pathname.startsWith('/api/')) return fail(404, 'এই API পাওয়া যায়নি।');
      return fail(404, 'পাওয়া যায়নি।');
    } catch (err) {
      // Store adapters may attach a user-facing Bengali message (e.g.
      // Firestore document-size limit); surface it instead of a generic 500.
      if (err && typeof err.userMessage === 'string' && err.userMessage) {
        return fail(Number(err.status) || 500, err.userMessage);
      }
      console.error('[core] error:', err);
      return fail(500, 'সার্ভারে সমস্যা হয়েছে। আবার চেষ্টা করুন।');
    }
  }

  return { handle, config: publicConfig() };
}
