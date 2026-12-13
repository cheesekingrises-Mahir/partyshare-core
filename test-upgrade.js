// Upgrade tests (2026-12-13): 50-member cap, 48h lifetime + next-day join,
// no idle seat reclaim, 500 MB aggregate quota (small override), folders
// (create/assign/move/filter/rename/delete), code content in file store,
// CV ATS scoring, Coming Soon tool count. Run: node test-upgrade.js
const assert = require('node:assert');
const ats = require('./public/js/ats.js');

let passed = 0, failed = 0;
function check(label, cond, detail) {
  if (cond) { passed++; console.log(`[PASS] ${label}`); }
  else { failed++; console.log(`[FAIL] ${label}${detail ? ' — ' + detail : ''}`); }
}

async function main() {
  const { createCore, DEFAULT_CONFIG } = await import('./lib/core.mjs');
  const { createMemoryStore } = await import('./lib/store-memory.mjs');

  async function direct(core, method, path, body, token, query) {
    const out = await core.handle(method, path, query || {},
      token ? { 'x-token': token } : {},
      body ? Buffer.from(JSON.stringify(body)) : Buffer.alloc(0), '10.1.0.1');
    let data = null;
    try { data = JSON.parse(out.body); } catch {}
    return { status: out.status, data, body: out.body };
  }
  const state = (core, code, token) =>
    direct(core, 'GET', '/api/party/state', null, token, { code });

  check('defaults: 50 members / 48h / 500MB / idle reclaim off',
    DEFAULT_CONFIG.maxMembers === 50 &&
    DEFAULT_CONFIG.partyTtlMs === 48 * 3600 * 1000 &&
    DEFAULT_CONFIG.maxPartyUploadBytes === 500 * 1024 * 1024 &&
    DEFAULT_CONFIG.guestIdleMs === 0);

  // ---- 50 cap: host + 49 join, 51st blocked ----
  {
    const core = createCore({ store: createMemoryStore(), createLimitPerHour: 100 });
    const host = await direct(core, 'POST', '/api/party/create',
      { name: 'Host', email: 'h@e.com' });
    const code = host.data.code;
    let joined = 0;
    for (let i = 1; i <= 49; i++) {
      const g = await direct(core, 'POST', '/api/party/join',
        { code, name: 'Guest' + i });
      if (g.status === 200) joined++;
    }
    check('50 cap: host + 49 guests all join', joined === 49, `joined=${joined}`);
    const fiftyFirst = await direct(core, 'POST', '/api/party/join',
      { code, name: 'Guest51' });
    check('50 cap: 51st blocked 403 English full message',
      fiftyFirst.status === 403 && /party is full/i.test(fiftyFirst.data.error) &&
      /50\/50/.test(fiftyFirst.data.error), fiftyFirst.body);
    const st = await state(core, code, host.data.token);
    check('50 cap: state memberCount=50 maxMembers=50',
      st.data.party.memberCount === 50 && st.data.party.maxMembers === 50);
  }

  // ---- 48h: next-day join sees everything; expired after 48h ----
  {
    const store = createMemoryStore();
    const core = createCore({ store });
    const host = await direct(core, 'POST', '/api/party/create',
      { name: 'Host', email: 'h@e.com' });
    const code = host.data.code;
    await direct(core, 'POST', '/api/party/message',
      { code, text: 'কালকের ক্লাসের নোট' }, host.data.token);
    const cf = await direct(core, 'POST', '/api/party/code',
      { code, filename: 'practice1.py', content: 'print("day1")' }, host.data.token);
    // Simulate next morning: party created 20h ago, guest lastSeen 20h ago
    const party = await store.getParty(code);
    const ago20h = new Date(Date.now() - 20 * 3600 * 1000).toISOString();
    party.createdAt = ago20h;
    party.expiresAt = new Date(Date.parse(ago20h) + 24 * 3600 * 1000).toISOString(); // old 24h stamp
    party.members[0].lastSeen = ago20h;
    await store.saveParty(party);
    const guest = await direct(core, 'POST', '/api/party/join',
      { code, name: 'NextDayGuest' });
    check('48h: next-day join works (old 24h expiry extended)',
      guest.status === 200, guest.body);
    const st = await state(core, code, guest.data.token);
    check('48h: next-day guest sees message + code file',
      st.data.party.shares.some((s) => s.text === 'কালকের ক্লাসের নোট') &&
      st.data.party.codeFiles.length === 1);
    const got = await direct(core, 'GET', '/api/party/code/get', null,
      guest.data.token, { code, codeId: cf.data.codeFile.id });
    check('48h: code content intact next day',
      got.data.codeFile.content === 'print("day1")');
    check('idle: host seat kept after 20h silence (no reclaim)',
      st.data.party.members.some((m) => m.isHost));
    // Past 48h -> expired
    const party2 = await store.getParty(code);
    const ago49h = new Date(Date.now() - 49 * 3600 * 1000).toISOString();
    party2.createdAt = ago49h;
    party2.expiresAt = new Date(Date.parse(ago49h) + 48 * 3600 * 1000).toISOString();
    await store.saveParty(party2);
    const late = await direct(core, 'POST', '/api/party/join', { code, name: 'Late' });
    check('48h: join after expiry -> 404 expired message',
      late.status === 404 && /expired/i.test(late.data.error), late.body);
    check('48h: expired party + code content cleaned from store',
      (await store.getParty(code)) === null &&
      (await store.getFile('code-' + cf.data.codeFile.id)) === null);
  }

  // ---- Quota: aggregate files+code+text with small override ----
  {
    const core = createCore({
      store: createMemoryStore(), maxUploadBytes: 1000, maxPartyUploadBytes: 100,
    });
    const host = await direct(core, 'POST', '/api/party/create',
      { name: 'Host', email: 'h@e.com' });
    const code = host.data.code, token = host.data.token;
    const up = (n) => direct(core, 'POST', '/api/party/upload', {
      code, filename: 'a.txt', mime: 'text/plain',
      dataBase64: Buffer.alloc(n, 65).toString('base64'),
    }, token);
    check('quota: 60B upload ok', (await up(60)).status === 201);
    const over = await up(50);
    check('quota: +50B over 100B aggregate -> 413 English',
      over.status === 413 && /total storage limit/i.test(over.data.error), over.body);
    const codeOver = await direct(core, 'POST', '/api/party/code',
      { code, filename: 'x.py', content: 'x'.repeat(41) }, token);
    check('quota: code bytes count toward quota -> 413', codeOver.status === 413);
    const codeOk = await direct(core, 'POST', '/api/party/code',
      { code, filename: 'x.py', content: 'x'.repeat(30) }, token);
    check('quota: 30B code fits (60+30<=100)', codeOk.status === 201, codeOk.body);
    const msgOver = await direct(core, 'POST', '/api/party/message',
      { code, text: 'y'.repeat(11) }, token);
    check('quota: text bytes count toward quota -> 413', msgOver.status === 413);
    const st = await state(core, code, token);
    check('quota: state.storage used=90 quota=100 remaining=10',
      st.data.party.storage.usedBytes === 90 &&
      st.data.party.storage.quotaBytes === 100 &&
      st.data.party.storage.remainingBytes === 10,
      JSON.stringify(st.data.party.storage));
  }

  // ---- Folders: create/assign/move/filter/rename/delete/persist ----
  {
    const store = createMemoryStore();
    const core = createCore({ store });
    const host = await direct(core, 'POST', '/api/party/create',
      { name: 'Host', email: 'h@e.com' });
    const code = host.data.code, token = host.data.token;
    const guest = await direct(core, 'POST', '/api/party/join', { code, name: 'G' });

    const f1 = await direct(core, 'POST', '/api/party/folder',
      { code, name: 'Practice Sheet' }, token);
    check('folders: create -> 201 with counts', f1.status === 201 &&
      f1.data.folder.name === 'Practice Sheet' && f1.data.folder.codeCount === 0, f1.body);
    const dup = await direct(core, 'POST', '/api/party/folder',
      { code, name: 'practice sheet' }, guest.data.token);
    check('folders: duplicate name (case-insensitive) -> 400', dup.status === 400);
    const empty = await direct(core, 'POST', '/api/party/folder',
      { code, name: '  ' }, token);
    check('folders: empty name -> 400', empty.status === 400);

    // 50 practice codes into the folder
    let made = 0;
    for (let i = 1; i <= 50; i++) {
      const r = await direct(core, 'POST', '/api/party/code', {
        code, filename: `practice${i}.py`, content: `print(${i})`,
        folderId: f1.data.folder.id,
      }, i % 2 ? token : guest.data.token);
      if (r.status === 201) made++;
    }
    check('folders: 50 practice codes saved into folder', made === 50, `made=${made}`);
    const unfiledCode = await direct(core, 'POST', '/api/party/code',
      { code, filename: 'loose.py', content: 'print(0)' }, token);
    check('folders: code without folder is unfiled',
      unfiledCode.status === 201 && unfiledCode.data.codeFile.folderId === null);

    const upIn = await direct(core, 'POST', '/api/party/upload', {
      code, filename: 'sheet.pdf', mime: 'application/pdf',
      dataBase64: Buffer.from('%PDF-1.4 test').toString('base64'),
      folderId: f1.data.folder.id,
    }, guest.data.token);
    check('folders: upload assigned to folder at upload',
      upIn.status === 201 && upIn.data.share.folderId === f1.data.folder.id, upIn.body);
    const badFolder = await direct(core, 'POST', '/api/party/upload', {
      code, filename: 'x.txt', mime: 'text/plain',
      dataBase64: Buffer.from('hi').toString('base64'), folderId: 'no-such',
    }, token);
    check('folders: upload to missing folder -> 400', badFolder.status === 400);

    const listIn = await direct(core, 'GET', '/api/party/code/list', null, token,
      { code, folderId: f1.data.folder.id });
    check('folders: code/list?folderId filters to 50',
      listIn.data.codeFiles.length === 50);
    const listUnfiled = await direct(core, 'GET', '/api/party/code/list', null, token,
      { code, folderId: 'unfiled' });
    check('folders: code/list?folderId=unfiled -> 1',
      listUnfiled.data.codeFiles.length === 1 &&
      listUnfiled.data.codeFiles[0].filename === 'loose.py');

    // Move loose code into folder, then back out
    const mv = await direct(core, 'POST', '/api/party/move', {
      code, kind: 'code', itemId: unfiledCode.data.codeFile.id,
      folderId: f1.data.folder.id,
    }, guest.data.token);
    check('folders: move code into folder -> 200', mv.status === 200, mv.body);
    let st = await state(core, code, token);
    check('folders: state counts after move (51 code, 1 file)',
      st.data.party.folders[0].codeCount === 51 &&
      st.data.party.folders[0].fileCount === 1,
      JSON.stringify(st.data.party.folders));
    check('folders: guest sees same folders (shared workspace)',
      (await state(core, code, guest.data.token)).data.party.folders.length === 1);
    const mvOut = await direct(core, 'POST', '/api/party/move', {
      code, kind: 'file', itemId: upIn.data.share.id, folderId: null,
    }, token);
    check('folders: move file out to unfiled -> 200', mvOut.status === 200);
    const mvBad = await direct(core, 'POST', '/api/party/move', {
      code, kind: 'code', itemId: 'nope', folderId: null,
    }, token);
    check('folders: move missing item -> 404', mvBad.status === 404);

    // Comments still work on foldered code
    const cm = await direct(core, 'POST', '/api/party/code/comment', {
      code, codeId: unfiledCode.data.codeFile.id, text: 'এখানে bug আছে',
    }, guest.data.token);
    check('folders: comment/debug still works', cm.status === 201);

    // Rename by creator ok, by other guest blocked, delete keeps contents
    const f2 = await direct(core, 'POST', '/api/party/folder',
      { code, name: 'Class Codes' }, guest.data.token);
    const renameByOther = await direct(core, 'POST', '/api/party/folder/rename',
      { code, folderId: f2.data.folder.id, name: 'Hacked' }, token);
    check('folders: host can rename guest folder', renameByOther.status === 200);
    const guest2 = await direct(core, 'POST', '/api/party/join', { code, name: 'G2' });
    const renameBlocked = await direct(core, 'POST', '/api/party/folder/rename',
      { code, folderId: f1.data.folder.id, name: 'Hacked' }, guest2.data.token);
    check('folders: unrelated guest rename -> 403', renameBlocked.status === 403);
    const del = await direct(core, 'POST', '/api/party/folder/delete',
      { code, folderId: f1.data.folder.id }, token);
    check('folders: delete folder -> 200', del.status === 200, del.body);
    st = await state(core, code, token);
    check('folders: contents survive folder delete as unfiled (51 code files)',
      st.data.party.codeFiles.length === 51 &&
      st.data.party.codeFiles.every((c) => !c.folderId));

    // Persistence: new core instance over same store (server restart)
    const core2 = createCore({ store });
    const st2 = await state(core2, code, token);
    check('folders: state persists across core restart',
      st2.status === 200 && st2.data.party.codeFiles.length === 51 &&
      st2.data.party.folders.length === 1);
    const got = await direct(core2, 'GET', '/api/party/code/get', null, token,
      { code, codeId: unfiledCode.data.codeFile.id });
    check('code content from file store after restart',
      got.data.codeFile.content === 'print(0)');
  }

  // ---- Legacy party (no folders field, inline code content) ----
  {
    const store = createMemoryStore();
    const core = createCore({ store });
    const host = await direct(core, 'POST', '/api/party/create',
      { name: 'Host', email: 'h@e.com' });
    const party = await store.getParty(host.data.code);
    delete party.folders;
    party.codeFiles.push({
      id: 'legacy1', filename: 'old.py', displayName: 'old.py', language: 'python',
      content: 'print("legacy")', size: 15, senderId: party.members[0].id,
      senderName: 'Host', createdAt: new Date().toISOString(), comments: [],
    });
    await store.saveParty(party);
    const st = await state(core, host.data.code, host.data.token);
    check('legacy: party without folders field loads, folders=[]',
      st.status === 200 && Array.isArray(st.data.party.folders));
    const got = await direct(core, 'GET', '/api/party/code/get', null,
      host.data.token, { code: host.data.code, codeId: 'legacy1' });
    check('legacy: inline code content still readable',
      got.data.codeFile.content === 'print("legacy")');
  }

  // ---- ATS scoring ----
  {
    const cv = [
      'Rahim Uddin', 'rahim@example.com | +880 1712-345678 | github.com/rahim',
      'Summary', 'Frontend developer with 3 years building web apps in JavaScript and React for many users and clients.',
      'Experience', 'Frontend Developer, TechBD (2022-2025)',
      '- Built React dashboard used by 5000 users, improved load time by 40%',
      '- Led a team of 4 members, delivered 12 projects with 95% client satisfaction',
      '- Wrote JavaScript and CSS for responsive pages used by 20000 users monthly',
      'Skills', 'JavaScript, React, HTML, CSS, Git, REST API, testing',
      'Education', 'BSc in Computer Science, University of Dhaka (2018-2022)',
      'Projects', 'PartyShare real-time sharing app built with JavaScript',
      'More detail about coursework, teamwork, communication, problem solving,',
      'debugging, code review, deployment, documentation and mentoring juniors',
      'in the team every single week during the whole year of work there.',
    ].join('\n');
    const job = 'Frontend Developer skilled in JavaScript, React, TypeScript, HTML, CSS, Git, REST API, testing, responsive design.';
    const r = ats.analyze(cv, job);
    check('ATS: strong CV scores >= 60', r.score >= 60, `score=${r.score}`);
    check('ATS: matched includes javascript/react', r.matchedKeywords.includes('javascript') &&
      r.matchedKeywords.includes('react'));
    check('ATS: missing includes typescript', r.missingKeywords.includes('typescript'));
    check('ATS: deterministic (same input, same score)',
      ats.analyze(cv, job).score === r.score);
    const weak = ats.analyze('I want a job. I am good.', job);
    check('ATS: weak CV scores low + suggestions given',
      weak.score < 40 && weak.suggestions.length >= 3, `score=${weak.score}`);
    const noJob = ats.analyze(cv, '');
    check('ATS: no job description -> keyword check 0 with hint',
      noJob.checks.find((c) => c.id === 'keywords').points === 0);
    assert.ok(r.checks.length === 6);
  }

  // ---- Coming Soon count = 31, ATS not among them ----
  {
    const fs = require('node:fs');
    const src = fs.readFileSync(__dirname + '/public/js/tools.js', 'utf8');
    const entries = src.match(/\['[^']+', '[^']+', '(organize|convert|edit|smart)'\]/g) || [];
    check('tools: exactly 31 Coming Soon entries', entries.length === 31,
      `count=${entries.length}`);
    check('tools: cards are non-interactive (aria-disabled, no button)',
      src.includes('aria-disabled="true"') && !src.includes('<button class="tool-card'));
  }

  console.log(`\n===== UPGRADE TOTAL: ${passed} passed, ${failed} failed =====`);
  if (failed) process.exit(1);
}

main().catch((err) => { console.error('Upgrade tests crashed:', err); process.exit(1); });
