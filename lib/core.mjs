// PartyShare Core — shared logic used by local server, Netlify and Vercel.
// 6-digit party code, max 50 members, 48-hour parties, folders/workspace,
// 500 MB aggregate storage quota, live text/image/file/code sharing.
//
// Store interface (all async, so Firebase/Supabase can replace it later):
//   getParty(code) -> party|null, saveParty(party), deleteParty(code)
//   listParties() -> party[] (admin overview only)
//   putFile(fileId, Buffer), getFile(fileId) -> Buffer|null, deleteFile(fileId)
//
// Config (createCore options, all optional; adapters pass platform limits):
//   maxMembers           members per party     (50 = host + 49)
//   maxUploadBytes       per-file limit        (local 10 MB, serverless 3 MB)
//   maxPartyUploadBytes  per-party storage quota (500 MB aggregate: files +
//                        code + text; a single file is still per-file capped)
//   maxShares            per-party share cap   (1000)
//   partyTtlMs           party lifetime        (48 h from creation)
//   guestIdleMs          idle-guest seat reclaim (0 = disabled by default, so
//                        members keep seats for next-day use until expiry)
//   createLimitPerHour   party creations per IP per hour (10)
//   maxCodeBytes         per code-file limit (200 KB of UTF-8 text)
//   maxCodeFiles         code files per party (100)
//   maxCommentsPerFile   comments per code file (200)
//   adminPassword        owner-only admin overview password, from the
//                        ADMIN_PASSWORD env var (server-side only; unset =
//                        admin endpoint disabled). Never sent to frontend.
import crypto from 'node:crypto';

export const MAX_MEMBERS = 50;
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
  maxMembers: MAX_MEMBERS,
  maxUploadBytes: MAX_UPLOAD_BYTES,
  maxPartyUploadBytes: 500 * 1024 * 1024,
  maxShares: 1000,
  partyTtlMs: 48 * 60 * 60 * 1000,
  guestIdleMs: 0, // disabled: seats are kept until the party expires (48 h)
  createLimitPerHour: 10,
  maxCodeBytes: MAX_CODE_BYTES,
  maxCodeFiles: 500,
  maxCommentsPerFile: 200,
  maxFolders: 100,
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
  if (e.MAX_MEMBERS) cfg.maxMembers = positiveNumber(e.MAX_MEMBERS, undefined);
  if (e.MAX_SHARES) cfg.maxShares = positiveNumber(e.MAX_SHARES, undefined);
  if (e.MAX_FOLDERS) cfg.maxFolders = positiveNumber(e.MAX_FOLDERS, undefined);
  if (e.PARTY_TTL_MS) cfg.partyTtlMs = positiveNumber(e.PARTY_TTL_MS, undefined);
  else if (e.PARTY_TTL_HOURS) cfg.partyTtlMs = positiveNumber(e.PARTY_TTL_HOURS, 0) * 3600 * 1000 || undefined;
  if (e.GUEST_IDLE_MS !== undefined && e.GUEST_IDLE_MS !== '') {
    const n = Number(e.GUEST_IDLE_MS);
    if (Number.isFinite(n) && n >= 0) cfg.guestIdleMs = n; // 0 = disabled
  } else if (e.GUEST_IDLE_MINUTES) cfg.guestIdleMs = positiveNumber(e.GUEST_IDLE_MINUTES, 0) * 60 * 1000 || undefined;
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
    maxMembers: Math.floor(positiveNumber(options.maxMembers, DEFAULT_CONFIG.maxMembers)),
    maxUploadBytes: positiveNumber(options.maxUploadBytes, DEFAULT_CONFIG.maxUploadBytes),
    maxPartyUploadBytes: positiveNumber(options.maxPartyUploadBytes, DEFAULT_CONFIG.maxPartyUploadBytes),
    maxShares: Math.floor(positiveNumber(options.maxShares, DEFAULT_CONFIG.maxShares)),
    partyTtlMs: positiveNumber(options.partyTtlMs, DEFAULT_CONFIG.partyTtlMs),
    guestIdleMs: (options.guestIdleMs === undefined || options.guestIdleMs === null)
      ? DEFAULT_CONFIG.guestIdleMs
      : Math.max(0, Number(options.guestIdleMs) || 0),
    createLimitPerHour: Math.floor(positiveNumber(options.createLimitPerHour, DEFAULT_CONFIG.createLimitPerHour)),
    maxCodeBytes: Math.floor(positiveNumber(options.maxCodeBytes, DEFAULT_CONFIG.maxCodeBytes)),
    maxCodeFiles: Math.floor(positiveNumber(options.maxCodeFiles, DEFAULT_CONFIG.maxCodeFiles)),
    maxCommentsPerFile: Math.floor(positiveNumber(options.maxCommentsPerFile, DEFAULT_CONFIG.maxCommentsPerFile)),
    maxFolders: Math.floor(positiveNumber(options.maxFolders, DEFAULT_CONFIG.maxFolders)),
  };
  const adminPassword = typeof options.adminPassword === 'string' ? options.adminPassword : '';
  const adminFails = new Map(); // ip -> [timestamps of FAILED admin attempts]
  const joinFails = new Map(); // ip -> [timestamps of FAILED joins]
  const creates = new Map(); // ip -> [timestamps of successful creations]

  function publicConfig() {
    return {
      maxMembers: cfg.maxMembers,
      maxUploadBytes: cfg.maxUploadBytes,
      maxUploadLabel: formatMB(cfg.maxUploadBytes),
      maxPartyUploadBytes: cfg.maxPartyUploadBytes,
      maxPartyUploadLabel: formatMB(cfg.maxPartyUploadBytes),
      maxShares: cfg.maxShares,
      partyTtlMs: cfg.partyTtlMs,
      guestIdleMs: cfg.guestIdleMs,
      maxCodeBytes: cfg.maxCodeBytes,
      maxCodeLabel: Math.round(cfg.maxCodeBytes / 1024) + ' KB',
      maxCodeFiles: cfg.maxCodeFiles,
      maxCommentsPerFile: cfg.maxCommentsPerFile,
      maxFolders: cfg.maxFolders,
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
      folderId: f.folderId || null,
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
    // Parties created under the old 24 h rule are extended to the current
    // lifetime (48 h from creation); a later stored expiry always wins.
    const created = Date.parse(party.createdAt || '');
    const fromCreation = Number.isFinite(created) ? created + cfg.partyTtlMs : NaN;
    const stored = Date.parse(party.expiresAt || '');
    const best = Math.max(
      Number.isFinite(fromCreation) ? fromCreation : -Infinity,
      Number.isFinite(stored) ? stored : -Infinity);
    return Number.isFinite(best) ? new Date(best).toISOString() : null;
  }
  // Aggregate storage quota: uploaded files/images + code files + text
  // messages + comments. Code shares in the feed carry size:null so code
  // bytes are counted once, from codeFiles.
  function usedBytes(party) {
    let total = 0;
    for (const sh of party.shares || []) {
      if (sh.type === 'file' || sh.type === 'image') total += sh.size || 0;
      else if (sh.type === 'text') total += Buffer.byteLength(sh.text || '', 'utf8');
    }
    for (const f of party.codeFiles || []) {
      total += f.size || Buffer.byteLength(f.content || '', 'utf8');
      for (const c of f.comments || []) total += Buffer.byteLength(c.text || '', 'utf8');
    }
    return total;
  }
  function storageInfo(party) {
    const used = usedBytes(party);
    return {
      usedBytes: used,
      quotaBytes: cfg.maxPartyUploadBytes,
      remainingBytes: Math.max(0, cfg.maxPartyUploadBytes - used),
      quotaLabel: formatMB(cfg.maxPartyUploadBytes),
    };
  }
  const quotaError = () => fail(413,
    `This party has reached its total storage limit (${formatMB(cfg.maxPartyUploadBytes)}). Please start a new party.`);
  function foldersOf(party) {
    if (!Array.isArray(party.folders)) party.folders = [];
    return party.folders;
  }
  function publicFolders(party) {
    return foldersOf(party).map((f) => ({
      id: f.id, name: f.name,
      createdById: f.createdById, createdByName: f.createdByName,
      createdAt: f.createdAt,
      fileCount: (party.shares || []).filter(
        (sh) => (sh.type === 'file' || sh.type === 'image') && sh.folderId === f.id).length,
      codeCount: (party.codeFiles || []).filter((c) => c.folderId === f.id).length,
    }));
  }
  // Validate a folderId from a request: undefined/null/''/'unfiled' -> null
  // (unfiled); a real id must exist. Returns { folderId } or { error }.
  function resolveFolderId(party, raw) {
    if (raw === undefined || raw === null || raw === '' || raw === 'unfiled') {
      return { folderId: null };
    }
    const f = foldersOf(party).find((x) => x.id === raw);
    if (!f) return { error: fail(400, 'That folder could not be found. Please check the folder list again.') };
    return { folderId: f.id };
  }
  function cleanFolderName(v) {
    return typeof v === 'string' ? v.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
  }
  function publicParty(party) {
    return {
      code: party.code,
      createdAt: party.createdAt,
      expiresAt: partyExpiresAt(party),
      maxMembers: cfg.maxMembers,
      storage: storageInfo(party),
      folders: publicFolders(party),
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
        displayName: s.displayName || null, folderId: s.folderId || null,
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
    for (const f of party.codeFiles || []) {
      if (f.contentFileId) { try { await store.deleteFile(f.contentFileId); } catch {} }
    }
    await store.deleteParty(party.code);
  }
  // Code content lives in the file store (chunked docs in Firestore), not
  // inside the party record — 50 practice codes must not blow the ~900 KB
  // party-document cap. Legacy parties keep inline `content`; both read.
  async function codeContent(f) {
    if (typeof f.content === 'string') return f.content;
    if (f.contentFileId) {
      const buf = await store.getFile(f.contentFileId);
      if (buf) return buf.toString('utf8');
    }
    return '';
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
    if (!Array.isArray(party.shares)) party.shares = [];
    if (!Array.isArray(party.codeFiles)) party.codeFiles = [];
    foldersOf(party); // legacy parties have no folders field
    if (cfg.guestIdleMs > 0) {
      const now = Date.now();
      const before = party.members.length;
      party.members = party.members.filter((m) => {
        if (m.isHost) return true;
        const seen = Date.parse(m.lastSeen || m.joinedAt || '');
        return !Number.isFinite(seen) || now - seen <= cfg.guestIdleMs;
      });
      if (party.members.length !== before) await store.saveParty(party);
    }
    return { party };
  }

  async function authMember(code, token) {
    if (!/^\d{6}$/.test(code || '')) return { error: fail(400, 'Please enter a valid 6-digit party code.') };
    const { party, expired } = await loadParty(code);
    if (!party) {
      return {
        error: fail(404, expired
          ? 'This party has expired. Please start a new party to get a new code.'
          : 'No party was found for this code. It may have ended, or the code may be wrong.'),
      };
    }
    if (!token) return { error: fail(401, 'Your session could not be found. Please join again.') };
    const member = party.members.find((m) => m.token === token);
    if (!member) {
      return { error: fail(401, 'You are not a member of this party. Please join again.') };
    }
    return { party, member };
  }

  // Heartbeat: state polling refreshes lastSeen, throttled hard — with 50
  // members polling every 2s, saving the whole party doc per poll would
  // burn Firestore's free write quota. 2 min is enough for the admin
  // online indicator (3 min window) when seat reclaim is disabled.
  async function touchMember(party, member) {
    const now = Date.now();
    const seen = Date.parse(member.lastSeen || '');
    const throttle = cfg.guestIdleMs > 0 ? Math.min(15000, cfg.guestIdleMs / 4) : 120000;
    if (!Number.isFinite(seen) || now - seen >= throttle) {
      member.lastSeen = new Date(now).toISOString();
      await store.saveParty(party);
    }
  }

  function sharesCapHit(party) {
    return party.shares.length >= cfg.maxShares;
  }
  const sharesCapError = () => fail(403,
    `This party has reached its sharing limit (${cfg.maxShares} items). Please start a new party.`);

  // Serialize all requests: two phones joining/uploading/polling at the same
  // moment must not overwrite each other's party state, break the member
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
      catch { return fail(400, 'Invalid data was sent.'); }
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
          return fail(503, 'The admin panel is not enabled. Set ADMIN_PASSWORD on the server.');
        }
        if (windowed(adminFails, ip, ADMIN_FAIL_WINDOW_MS).length >= ADMIN_FAIL_LIMIT) {
          return fail(429, 'Too many incorrect admin password attempts. Please try again later.');
        }
        if (!adminPasswordMatches(h['x-admin-password'])) {
          const arr = adminFails.get(ip) || [];
          arr.push(Date.now());
          adminFails.set(ip, arr);
          return fail(401, 'Incorrect admin password.');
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
            maxMembers: cfg.maxMembers,
            shareCount: (party.shares || []).length,
            codeFileCount: (party.codeFiles || []).length,
            folderCount: foldersOf(party).length,
            storage: storageInfo(party),
            members: party.members.map((m) => ({
              name: m.name,
              email: m.email || null,
              role: m.isHost ? 'host' : 'guest',
              joinedAt: m.joinedAt,
              lastSeen: m.lastSeen || m.joinedAt,
              online: now - Date.parse(m.lastSeen || m.joinedAt || 0) <= 180000,
            })),
          });
          for (const m of party.members) {
            activity.push({
              type: 'join', partyCode: party.code, senderName: m.name,
              label: m.isHost ? 'Created the party (Host)' : 'Joined the party',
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
        if (!name) return fail(400, 'Please enter your name.');
        if (!isEmail(email)) return fail(400, 'Please enter a valid email.');
        if (createRateLimited(ip)) {
          return fail(429, 'Too many parties were created in the last hour. Please try again later.');
        }
        let code = '';
        for (let i = 0; i < 50; i++) {
          code = String(crypto.randomInt(100000, 1000000));
          if (!(await store.getParty(code))) break;
          code = '';
        }
        if (!code) return fail(500, 'Could not create a code. Please try again.');
        const nowIso = new Date().toISOString();
        const member = {
          id: newId(), name, email, isHost: true,
          token: newToken(), joinedAt: nowIso, lastSeen: nowIso,
        };
        const party = {
          code, createdAt: nowIso,
          expiresAt: new Date(Date.now() + cfg.partyTtlMs).toISOString(),
          members: [member], shares: [], codeFiles: [], folders: [],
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
            return fail(429, 'Too many incorrect attempts. Please try again later.');
          }
          recordJoinFail(ip);
          return fail(400, 'Please enter a valid 6-digit party code.');
        }
        if (!name) return fail(400, 'Please enter your name.');
        const { party, expired } = await loadParty(code);
        if (!party) {
          if (expired) {
            return fail(404, 'This party has expired. Ask the host to start a new party.');
          }
          if (joinRateLimited(ip)) {
            return fail(429, 'Too many incorrect attempts. Please try again later.');
          }
          recordJoinFail(ip);
          return fail(404, 'No party was found for this code. Please check the code again.');
        }
        if (party.members.length >= cfg.maxMembers) {
          return fail(403, `Sorry, this party is full (${cfg.maxMembers}/${cfg.maxMembers} people). A party can hold up to ${cfg.maxMembers} people.`);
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
        if (!text) return fail(400, 'Write something first, then send.');
        if (text.length > 5000) return fail(400, 'That message is too long (maximum 5,000 characters).');
        if (sharesCapHit(auth.party)) return sharesCapError();
        if (usedBytes(auth.party) + Buffer.byteLength(text, 'utf8') > cfg.maxPartyUploadBytes) {
          return quotaError();
        }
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
        if (!filename) return fail(400, 'File name is missing.');
        const ext = extensionOf(filename);
        if (BLOCKED_EXTENSIONS.includes(ext)) {
          return fail(400, `For security, ${ext} files cannot be shared.`);
        }
        // MIME: reject CRLF/garbage outright; derive the stored type from
        // the extension allowlist instead of trusting the client.
        let clientMime = '';
        if (body.mime !== undefined && body.mime !== null && body.mime !== '') {
          if (typeof body.mime !== 'string' || !MIME_PATTERN.test(body.mime.trim())) {
            return fail(400, 'That file type (MIME) is not valid.');
          }
          clientMime = body.mime.trim().toLowerCase();
        }
        const mime = EXT_MIME[ext] ||
          (clientMime && !DANGEROUS_MIMES.has(clientMime) ? clientMime : 'application/octet-stream');
        if (typeof body.dataBase64 !== 'string' || !body.dataBase64) {
          return fail(400, 'File data is missing.');
        }
        // Strict base64: canonical alphabet/padding only, no whitespace.
        if (!BASE64_PATTERN.test(body.dataBase64)) {
          return fail(400, 'File data is invalid (base64).');
        }
        const buffer = Buffer.from(body.dataBase64, 'base64');
        if (buffer.toString('base64') !== body.dataBase64) {
          return fail(400, 'File data is invalid (base64).');
        }
        if (!buffer.length) return fail(400, 'That file is empty.');
        if (buffer.length > cfg.maxUploadBytes) {
          return fail(413, `That file is too large. You can share files up to ${formatMB(cfg.maxUploadBytes)}.`);
        }
        if (sharesCapHit(auth.party)) return sharesCapError();
        const folderRes = resolveFolderId(auth.party, body.folderId);
        if (folderRes.error) return folderRes.error;
        if (usedBytes(auth.party) + buffer.length > cfg.maxPartyUploadBytes) {
          return quotaError();
        }
        const isImage = PREVIEW_IMAGE_EXTS.includes(ext);
        const share = {
          id: newId(), type: isImage ? 'image' : 'file',
          filename, mime, size: buffer.length, fileId: newId(),
          folderId: folderRes.folderId,
          senderId: auth.member.id, senderName: auth.member.name,
          createdAt: new Date().toISOString(),
        };
        await store.putFile(share.fileId, buffer);
        auth.party.shares.push(share);
        auth.member.lastSeen = new Date().toISOString();
        try {
          await store.saveParty(auth.party);
        } catch (err) {
          try { await store.deleteFile(share.fileId); } catch {}
          throw err;
        }
        return json(201, { ok: true, share: publicParty(auth.party).shares.at(-1) });
      }

      // ---- Download / preview ----
      if (method === 'GET' && pathname === '/api/party/download') {
        const auth = await authMember(cleanCode(q.code), token);
        if (auth.error) return auth.error;
        const share = auth.party.shares.find((s) => s.id === q.shareId);
        if (!share || !share.fileId) return fail(404, 'That file could not be found.');
        const buffer = await store.getFile(share.fileId);
        if (!buffer) return fail(404, 'File data is missing.');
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
        if (!filename) return fail(400, 'Please enter a code file name (e.g. main.py).');
        const ext = extensionOf(filename);
        if (BLOCKED_CODE_EXTENSIONS.includes(ext)) {
          return fail(400, `For security, ${ext} files cannot be shared as code.`);
        }
        const content = typeof body.content === 'string' ? body.content
          : (typeof body.codeText === 'string' ? body.codeText : '');
        if (!content.trim()) return fail(400, 'Your code is empty — write or paste some code first.');
        if (content.includes('\u0000')) return fail(400, 'Your code contains invalid characters.');
        const size = Buffer.byteLength(content, 'utf8');
        if (size > cfg.maxCodeBytes) {
          return fail(413, `That code is too large. You can share up to ${Math.round(cfg.maxCodeBytes / 1024)} KB.`);
        }
        let language = typeof body.language === 'string'
          ? body.language.trim().toLowerCase() : '';
        if (!language || language === 'auto') language = languageForFilename(filename);
        if (!CODE_LANGUAGES.includes(language)) {
          return fail(400, 'That language is not supported. Choose from the list or keep Auto.');
        }
        if (!Array.isArray(auth.party.codeFiles)) auth.party.codeFiles = [];
        if (auth.party.codeFiles.length >= cfg.maxCodeFiles) {
          return fail(403, `This party has reached its code-file limit (${cfg.maxCodeFiles} files). Please start a new party.`);
        }
        if (sharesCapHit(auth.party)) return sharesCapError();
        const folderRes = resolveFolderId(auth.party, body.folderId);
        if (folderRes.error) return folderRes.error;
        if (usedBytes(auth.party) + size > cfg.maxPartyUploadBytes) return quotaError();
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
          id: newId(), filename, displayName, language, size,
          folderId: folderRes.folderId,
          senderId: auth.member.id, senderName: auth.member.name,
          createdAt: nowIso, comments: [],
        };
        // Content goes to the file store, not the party document.
        codeFile.contentFileId = 'code-' + codeFile.id;
        await store.putFile(codeFile.contentFileId, Buffer.from(content, 'utf8'));
        auth.party.codeFiles.push(codeFile);
        auth.party.shares.push({
          id: newId(), type: 'code', codeId: codeFile.id,
          filename, displayName, language, size: null,
          folderId: folderRes.folderId,
          senderId: auth.member.id, senderName: auth.member.name,
          createdAt: nowIso,
        });
        auth.member.lastSeen = nowIso;
        try {
          await store.saveParty(auth.party);
        } catch (err) {
          try { await store.deleteFile(codeFile.contentFileId); } catch {}
          throw err;
        }
        return json(201, {
          ok: true,
          codeFile: { ...publicCodeFile(codeFile, false), content },
        });
      }

      if (method === 'GET' && pathname === '/api/party/code/list') {
        const auth = await authMember(cleanCode(q.code), token);
        if (auth.error) return auth.error;
        let list = auth.party.codeFiles || [];
        if (q.folderId !== undefined) {
          const folderRes = resolveFolderId(auth.party, q.folderId === 'all' ? null : q.folderId);
          if (folderRes.error) return folderRes.error;
          if (q.folderId !== 'all') {
            list = list.filter((f) => (f.folderId || null) === folderRes.folderId);
          }
        }
        return json(200, {
          ok: true,
          codeFiles: list.map((f) => publicCodeFile(f, false)),
        });
      }

      if (method === 'GET' && (pathname === '/api/party/code/get' ||
          pathname === '/api/party/code/download')) {
        const auth = await authMember(cleanCode(q.code), token);
        if (auth.error) return auth.error;
        const codeId = q.codeId || q.fileId || q.id || '';
        const f = (auth.party.codeFiles || []).find((x) => x.id === codeId);
        if (!f) return fail(404, 'That code file could not be found.');
        const content = await codeContent(f);
        if (pathname.endsWith('/download')) {
          // Always text/plain attachment — .html/.js code is never rendered.
          const buf = Buffer.from(content, 'utf8');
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
        return json(200, { ok: true, codeFile: { ...publicCodeFile(f, false), content } });
      }

      // ---- Code comments / debug thread (per code file) ----
      if (method === 'POST' && pathname === '/api/party/code/comment') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        const codeId = body.codeId || body.fileId || q.codeId || '';
        const f = (auth.party.codeFiles || []).find((x) => x.id === codeId);
        if (!f) return fail(404, 'That code file could not be found.');
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        if (!text) return fail(400, 'Please write a comment first.');
        if (text.length > 2000) return fail(400, 'That comment is too long (maximum 2,000 characters).');
        if (!Array.isArray(f.comments)) f.comments = [];
        if (usedBytes(auth.party) + Buffer.byteLength(text, 'utf8') > cfg.maxPartyUploadBytes) {
          return quotaError();
        }
        if (f.comments.length >= cfg.maxCommentsPerFile) {
          return fail(403, `This code file has reached its comment limit (${cfg.maxCommentsPerFile} comments).`);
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
        if (!f) return fail(404, 'That code file could not be found.');
        return json(200, {
          ok: true, codeId: f.id,
          comments: publicCodeFile(f, false).comments,
        });
      }


      // ---- Folders / workspace (shared by all members, persisted) ----
      if (method === 'POST' && pathname === '/api/party/folder') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        const name = cleanFolderName(body.name);
        if (!name) return fail(400, 'Please enter a folder name (e.g. Practice Sheet).');
        const folders = foldersOf(auth.party);
        if (folders.length >= cfg.maxFolders) {
          return fail(403, `This party has reached its folder limit (${cfg.maxFolders} folders).`);
        }
        if (folders.some((f) => f.name.toLowerCase() === name.toLowerCase())) {
          return fail(400, 'A folder with that name already exists. Please choose another name.');
        }
        const folder = {
          id: newId(), name,
          createdById: auth.member.id, createdByName: auth.member.name,
          createdAt: new Date().toISOString(),
        };
        folders.push(folder);
        auth.member.lastSeen = folder.createdAt;
        await store.saveParty(auth.party);
        return json(201, { ok: true, folder: publicFolders(auth.party).find((f) => f.id === folder.id) });
      }

      if (method === 'GET' && pathname === '/api/party/folder/list') {
        const auth = await authMember(cleanCode(q.code), token);
        if (auth.error) return auth.error;
        return json(200, { ok: true, folders: publicFolders(auth.party) });
      }

      if (method === 'POST' && (pathname === '/api/party/folder/rename' ||
          pathname === '/api/party/folder/delete')) {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        const folders = foldersOf(auth.party);
        const folder = folders.find((f) => f.id === (body.folderId || body.id));
        if (!folder) return fail(404, 'That folder could not be found.');
        if (!auth.member.isHost && folder.createdById !== auth.member.id) {
          return fail(403, 'Only the host or the person who created this folder can rename or delete it.');
        }
        if (pathname.endsWith('/rename')) {
          const name = cleanFolderName(body.name);
          if (!name) return fail(400, 'Please enter a new folder name.');
          if (folders.some((f) => f.id !== folder.id &&
              f.name.toLowerCase() === name.toLowerCase())) {
            return fail(400, 'A folder with that name already exists. Please choose another name.');
          }
          folder.name = name;
        } else {
          // Deleting a folder never deletes contents: items become unfiled.
          auth.party.folders = folders.filter((f) => f.id !== folder.id);
          for (const sh of auth.party.shares) if (sh.folderId === folder.id) sh.folderId = null;
          for (const cf of auth.party.codeFiles) if (cf.folderId === folder.id) cf.folderId = null;
        }
        auth.member.lastSeen = new Date().toISOString();
        await store.saveParty(auth.party);
        return json(200, {
          ok: true, folders: publicFolders(auth.party),
          folder: pathname.endsWith('/rename')
            ? publicFolders(auth.party).find((f) => f.id === folder.id) : null,
        });
      }

      // Move a code file or an uploaded file/image into a folder (or unfiled)
      if (method === 'POST' && pathname === '/api/party/move') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        const folderRes = resolveFolderId(auth.party, body.folderId);
        if (folderRes.error) return folderRes.error;
        const kind = body.kind || (body.codeId ? 'code' : 'file');
        const itemId = body.itemId || body.codeId || body.shareId || body.id || '';
        if (kind === 'code') {
          const f = (auth.party.codeFiles || []).find((x) => x.id === itemId);
          if (!f) return fail(404, 'That code file could not be found.');
          f.folderId = folderRes.folderId;
          for (const sh of auth.party.shares) {
            if (sh.type === 'code' && sh.codeId === f.id) sh.folderId = folderRes.folderId;
          }
        } else if (kind === 'file') {
          const sh = auth.party.shares.find((x) => x.id === itemId &&
            (x.type === 'file' || x.type === 'image'));
          if (!sh) return fail(404, 'That file could not be found.');
          sh.folderId = folderRes.folderId;
        } else {
          return fail(400, 'Could not tell what to move (kind must be code or file).');
        }
        auth.member.lastSeen = new Date().toISOString();
        await store.saveParty(auth.party);
        return json(200, { ok: true, folderId: folderRes.folderId, folders: publicFolders(auth.party) });
      }

      // ---- Leave (guest) ----
      if (method === 'POST' && pathname === '/api/party/leave') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        if (auth.member.isHost) {
          return fail(400, 'You are the host. Use "End party" to close this party.');
        }
        auth.party.members = auth.party.members.filter((m) => m.id !== auth.member.id);
        await store.saveParty(auth.party);
        return json(200, { ok: true, left: true });
      }

      // ---- End party (host only) ----
      if (method === 'POST' && pathname === '/api/party/end') {
        const auth = await authMember(cleanCode(body.code || q.code), token);
        if (auth.error) return auth.error;
        if (!auth.member.isHost) return fail(403, 'Only the host can end this party.');
        await deletePartyAndFiles(auth.party);
        return json(200, { ok: true, ended: true });
      }

      if (pathname.startsWith('/api/')) return fail(404, 'That API endpoint was not found.');
      return fail(404, 'Not found.');
    } catch (err) {
      // Store adapters may attach a user-facing message (e.g.
      // Firestore document-size limit); surface it instead of a generic 500.
      if (err && typeof err.userMessage === 'string' && err.userMessage) {
        return fail(Number(err.status) || 500, err.userMessage);
      }
      console.error('[core] error:', err);
      return fail(500, 'Something went wrong on the server. Please try again.');
    }
  }

  return { handle, config: publicConfig() };
}
