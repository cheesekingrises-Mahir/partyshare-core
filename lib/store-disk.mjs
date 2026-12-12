// Disk store adapter for local development (server.js).
// Parties persist in <dataDir>/db.json, uploaded bytes in <dataDir>/uploads/.
import fs from 'node:fs';
import path from 'node:path';

export function createDiskStore(dataDir) {
  const dir = path.resolve(dataDir);
  const uploadsDir = path.join(dir, 'uploads');
  const dbPath = path.join(dir, 'db.json');
  fs.mkdirSync(uploadsDir, { recursive: true });

  let db = { parties: {} };
  if (fs.existsSync(dbPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(dbPath, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.parties) db = parsed;
    } catch {
      // Corrupt db.json: start empty rather than crash; keep the bad file.
      try { fs.renameSync(dbPath, dbPath + '.corrupt-' + Date.now()); } catch {}
      db = { parties: {} };
    }
  }

  function persist() {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = dbPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
    fs.renameSync(tmp, dbPath); // atomic-ish replace
  }

  function safeFilePath(fileId) {
    const safe = String(fileId).replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safe) throw new Error('invalid file id');
    return path.join(uploadsDir, safe);
  }

  return {
    kind: 'disk',
    dataDir: dir,
    async listParties() {
      return Object.values(db.parties).map((p) => structuredClone(p));
    },
    async getParty(code) {
      const p = db.parties[code];
      return p ? structuredClone(p) : null;
    },
    async saveParty(party) {
      db.parties[party.code] = structuredClone(party);
      persist();
    },
    async deleteParty(code) {
      delete db.parties[code];
      persist();
    },
    async putFile(fileId, buffer) {
      fs.writeFileSync(safeFilePath(fileId), buffer);
    },
    async getFile(fileId) {
      const p = safeFilePath(fileId);
      if (!fs.existsSync(p)) return null;
      return fs.readFileSync(p);
    },
    async deleteFile(fileId) {
      try { fs.unlinkSync(safeFilePath(fileId)); } catch {}
    },
  };
}
