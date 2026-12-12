// In-memory store adapter (Netlify / Vercel serverless demo).
// WARNING: data lives only inside one warm function instance.
// It does NOT persist across restarts or across instances.
// For production, implement this same interface with Firebase / Supabase.
export function createMemoryStore() {
  const parties = new Map(); // code -> party object
  const files = new Map(); // fileId -> Buffer

  return {
    kind: 'memory',
    async listParties() {
      return [...parties.values()].map((p) => structuredClone(p));
    },
    async getParty(code) {
      const p = parties.get(code);
      return p ? structuredClone(p) : null;
    },
    async saveParty(party) {
      parties.set(party.code, structuredClone(party));
    },
    async deleteParty(code) {
      parties.delete(code);
    },
    async putFile(fileId, buffer) {
      files.set(fileId, Buffer.from(buffer));
    },
    async getFile(fileId) {
      const b = files.get(fileId);
      return b ? Buffer.from(b) : null;
    },
    async deleteFile(fileId) {
      files.delete(fileId);
    },
  };
}
