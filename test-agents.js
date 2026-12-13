// PartyShare Core — multi-agent test.
// Spawns the local server on an ephemeral port with a temp data dir,
// simulates Host + Guest1..Guest5 as separate API clients (separate tokens),
// checks the 7th member is blocked, sharing, downloads, leave/rejoin,
// persistence across a server restart, and host end.
// Run: node test-agents.js   (exit code non-zero on any failure)
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = __dirname;
let passed = 0;
let failed = 0;
const failures = [];

function check(agent, label, condition, detail) {
  if (condition) {
    passed++;
    console.log(`[PASS] ${agent}: ${label}`);
  } else {
    failed++;
    failures.push(`${agent}: ${label}${detail ? ' — ' + detail : ''}`);
    console.log(`[FAIL] ${agent}: ${label}${detail ? ' — ' + detail : ''}`);
  }
}

function startServer(dataDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
      env: { ...process.env, PORT: '0', DATA_DIR: dataDir },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error('server start timeout: ' + out)), 10000);
    child.stdout.on('data', (d) => {
      out += d.toString();
      const m = out.match(/http:\/\/localhost:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ child, base: `http://127.0.0.1:${m[1]}` });
      }
    });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`server exited early (${code}): ${out}`));
    });
  });
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => { try { child.kill('SIGKILL'); } catch {} resolve(); }, 3000);
  });
}

// One API client = one agent (own token)
function makeClient(base, label) {
  const client = { label, base, code: null, token: null, memberId: null, name: null, isHost: false };
  client.call = async (method, p, body, useToken = true) => {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (useToken && client.token) headers['x-token'] = client.token;
    const res = await fetch(client.base + p, {
      method, headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { status: res.status, data, text, headers: res.headers };
  };
  client.state = () => client.call('GET', `/api/party/state?code=${client.code}`);
  return client;
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'partyshare-test-'));
  let server = await startServer(dataDir);
  console.log(`Test server: ${server.base}  (temp data: ${dataDir})\n`);

  try {
    // ---- Static pages ----
    for (const p of ['/', '/party.html', '/css/style.css', '/js/api.js', '/js/ui.js', '/js/home.js', '/js/party.js', '/admin.html', '/js/admin.js']) {
      const res = await fetch(server.base + p);
      const body = await res.text();
      check('Static', `GET ${p} -> 200`, res.status === 200 && body.length > 0, `status=${res.status}`);
    }
    const home = await (await fetch(server.base + '/')).text();
    check('Static', 'home has create + join forms', home.includes('create-form') && home.includes('join-form'));
    check('Static', 'home upload label is dynamic (data-upload-limit, no hardcoded 10 MB)',
      home.includes('data-upload-limit') && !home.includes('10 MB'));
    const partyHtml = await (await fetch(server.base + '/party.html')).text();
    check('Static', 'party file/image inputs allow multiple selection',
      (partyHtml.match(/multiple/g) || []).length >= 2);
    check('Static', 'home dashboard: gradient hero + stat cards + ATS + tools',
      home.includes('class="grad"') && home.includes('stat-strip') &&
      home.includes('id="ats"') && home.includes('id="tools-grid"') &&
      home.includes('Hind+Siliguri'));
    check('Static', 'English-first UI + small Bangla hint + text motion hooks',
      home.includes('<html lang="en">') && home.includes('One <span class="grad">6-digit code.</span>') &&
      home.includes('class="bn-hint"') && home.includes('data-reveal') &&
      home.includes('data-count') && partyHtml.includes('Party chat') &&
      partyHtml.includes('Write or paste a message'));
    check('Static', 'party is WhatsApp-like (composer CODE button, mobile tabs, code dialog/viewer/comments)',
      partyHtml.includes('id="code-btn"') && partyHtml.includes('party-tabs') &&
      partyHtml.includes('id="code-dialog"') && partyHtml.includes('id="code-viewer"') &&
      partyHtml.includes('id="comment-input"') && partyHtml.includes('id="viewer-tabs"'));
    const css = await (await fetch(server.base + '/css/style.css')).text();
    check('Static', 'css carries indigo/teal gradient (no pink) + bubbles + guards',
      css.includes('#4338ca') && css.includes('#0d9488') &&
      !css.includes('#db2777') && !css.includes('#ec4899') &&
      css.includes('.msg.own .msg-bubble') && css.includes('box-sizing: border-box') &&
      css.includes('overflow-x: hidden') && css.includes('prefers-reduced-motion') &&
      css.includes('ps-logo-in') && home.includes('Share<span>Party</span>'));
    check('Static', 'splash intro + refined logo/icons + favicon',
      home.includes('id="splash"') && home.includes('One code. Your whole class, connected.') &&
      home.includes('sp-splash-seen') && home.includes('/favicon.svg') &&
      css.includes('.splash-bar') && css.includes('html.splash-on') &&
      partyHtml.includes('/favicon.svg'));
    const cfgRes = await fetch(server.base + '/api/config');
    const cfg = await cfgRes.json();
    check('Config', 'GET /api/config -> 50 members, 10 MB/file, 500 MB quota, TTL 48h',
      cfgRes.status === 200 && cfg.config.maxMembers === 50 &&
      cfg.config.maxUploadBytes === 10 * 1024 * 1024 &&
      cfg.config.maxPartyUploadBytes === 500 * 1024 * 1024 &&
      cfg.config.partyTtlMs === 48 * 3600 * 1000 && cfg.config.maxShares === 1000,
      JSON.stringify(cfg));
    check('Config', '/api/config carries code limits (200 KB) + languages',
      cfg.config.maxCodeBytes === 200 * 1024 &&
      Array.isArray(cfg.config.codeLanguages) &&
      cfg.config.codeLanguages.includes('python'), JSON.stringify(cfg.config));

    const host = makeClient(server.base, 'Host');
    const guests = [1, 2, 3, 4, 5].map((i) => makeClient(server.base, `Guest${i}`));
    const seventh = makeClient(server.base, 'Guest7');

    // ---- Wrong code ----
    const wrong = await seventh.call('POST', '/api/party/join', { code: '000000', name: 'ভুল কোড' }, false);
    check('Guest7', 'wrong code rejected (404)', wrong.status === 404, `status=${wrong.status}`);

    // ---- Host creates ----
    const created = await host.call('POST', '/api/party/create',
      { name: 'হোস্ট রাহিম', email: 'host@example.com' }, false);
    check('Host', 'create party -> 201', created.status === 201, `status=${created.status} ${created.text}`);
    host.code = created.data && created.data.code;
    host.token = created.data && created.data.token;
    host.memberId = created.data && created.data.memberId;
    host.name = 'হোস্ট রাহিম';
    host.isHost = true;
    check('Host', 'got 6-digit code', /^\d{6}$/.test(host.code || ''), `code=${host.code}`);
    check('Host', 'got token + isHost', !!host.token && created.data.isHost === true);
    console.log(`       Party code: ${host.code}`);

    // ---- Guests 1..5 join ----
    for (let i = 0; i < guests.length; i++) {
      const g = guests[i];
      g.name = `অতিথি ${i + 1}`;
      const joined = await g.call('POST', '/api/party/join',
        { code: host.code, name: g.name }, false);
      check(g.label, 'join free -> 200', joined.status === 200, `status=${joined.status} ${joined.text}`);
      g.code = host.code;
      g.token = joined.data && joined.data.token;
      g.memberId = joined.data && joined.data.memberId;
      check(g.label, 'own separate token', !!g.token && g.token !== host.token);
    }
    const tokens = new Set([host, ...guests].map((c) => c.token));
    check('All', '6 distinct tokens', tokens.size === 6, `distinct=${tokens.size}`);

    // ---- 7th member joins too (cap is 50 now), then leaves ----
    const seventhJoin = await seventh.call('POST', '/api/party/join',
      { code: host.code, name: 'সপ্তম জন' }, false);
    check('Guest7', '7th member joins (cap 50) -> 200', seventhJoin.status === 200,
      `status=${seventhJoin.status} ${seventhJoin.text}`);
    seventh.code = host.code;
    seventh.token = seventhJoin.data && seventhJoin.data.token;
    const seventhLeave = await seventh.call('POST', '/api/party/leave', { code: host.code });
    check('Guest7', '7th member leaves again -> 200', seventhLeave.status === 200,
      `status=${seventhLeave.status}`);

    // ---- Everyone shares text ----
    const everyone = [host, ...guests];
    for (const c of everyone) {
      const r = await c.call('POST', '/api/party/message',
        { code: c.code, text: `হ্যালো, আমি ${c.name}` });
      check(c.label, 'share text -> 201', r.status === 201, `status=${r.status} ${r.text}`);
    }

    // ---- Guest1 shares an image (tiny 1x1 PNG) ----
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8Xw8AAwMCAO+ip1sAAAAASUVORK5CYII=';
    const pngBytes = Buffer.from(pngBase64, 'base64');
    const imgUp = await guests[0].call('POST', '/api/party/upload', {
      code: host.code, filename: 'ছবি.png', mime: 'image/png', dataBase64: pngBase64,
    });
    check('Guest1', 'share image -> 201, type=image',
      imgUp.status === 201 && imgUp.data.share.type === 'image', imgUp.text);
    const imageShareId = imgUp.data && imgUp.data.share.id;

    // ---- Guest2 shares a file with a Bangla filename ----
    const fileContent = Buffer.from('PartyShare টেস্ট ফাইল — বাংলা কনটেন্ট ১২৩\n', 'utf8');
    const fileUp = await guests[1].call('POST', '/api/party/upload', {
      code: host.code, filename: 'আমার-ফাইল.txt', mime: 'text/plain',
      dataBase64: fileContent.toString('base64'),
    });
    check('Guest2', 'share Bangla-named file -> 201, type=file',
      fileUp.status === 201 && fileUp.data.share.type === 'file' &&
      fileUp.data.share.filename === 'আমার-ফাইল.txt', fileUp.text);
    const fileShareId = fileUp.data && fileUp.data.share.id;

    // ---- Blocked extension ----
    const exeUp = await guests[2].call('POST', '/api/party/upload', {
      code: host.code, filename: 'bad.exe', mime: 'application/octet-stream',
      dataBase64: Buffer.from('MZ').toString('base64'),
    });
    check('Guest3', '.exe upload blocked (400)', exeUp.status === 400, `status=${exeUp.status}`);

    // ---- Code files: create (auto language), duplicate name, comments ----
    const pyCode = 'def jog(a, b):\n    return a + b  # <script>alert(1)</script>\n\nprint(jog(2, 3))\n';
    const codeUp = await guests[0].call('POST', '/api/party/code', {
      code: host.code, filename: 'main.py', language: 'auto', content: pyCode,
    });
    check('Guest1', 'share code main.py -> 201, language auto=python, content echoed',
      codeUp.status === 201 && codeUp.data.codeFile.language === 'python' &&
      codeUp.data.codeFile.content === pyCode &&
      codeUp.data.codeFile.displayName === 'main.py', codeUp.text);
    const codeId1 = codeUp.data && codeUp.data.codeFile.id;

    const dupCode = 'print("host version")\n';
    const dupUp = await host.call('POST', '/api/party/code', {
      code: host.code, filename: 'main.py', content: dupCode,
    });
    check('Host', 'duplicate filename allowed, display suffix, distinct id (no overwrite)',
      dupUp.status === 201 && dupUp.data.codeFile.id !== codeId1 &&
      dupUp.data.codeFile.displayName === 'main (2).py' &&
      dupUp.data.codeFile.filename === 'main.py', dupUp.text);
    const codeId2 = dupUp.data && dupUp.data.codeFile.id;
    const getFirst = await guests[1].call('GET',
      `/api/party/code/get?code=${host.code}&codeId=${codeId1}`);
    check('Guest2', 'get code -> exact content (XSS payload stays plain text)',
      getFirst.status === 200 && getFirst.data.codeFile.content === pyCode &&
      getFirst.data.codeFile.senderName === guests[0].name, getFirst.text);
    const listCode = await guests[2].call('GET', `/api/party/code/list?code=${host.code}`);
    check('Guest3', 'list code files -> 2 with sharer/time/language, no body in list',
      listCode.status === 200 && listCode.data.codeFiles.length === 2 &&
      listCode.data.codeFiles.every((f) => f.senderName && f.createdAt && f.language) &&
      !('content' in listCode.data.codeFiles[0]), listCode.text);

    // Comments / debug thread on codeId1
    const comment1 = await guests[1].call('POST', '/api/party/code/comment', {
      code: host.code, codeId: codeId1, text: 'jog() ঠিক আছে, কিন্তু b=0 হলে ভাগে সমস্যা হবে।',
    });
    check('Guest2', 'comment on code file -> 201 with name/time',
      comment1.status === 201 && comment1.data.comment.senderName === guests[1].name &&
      !!comment1.data.comment.createdAt, comment1.text);
    const comment2 = await guests[0].call('POST', '/api/party/code/comment', {
      code: host.code, codeId: codeId1, text: 'ঠিক করছি, ধন্যবাদ!',
    });
    check('Guest1', 'reply comment -> 201, count=2',
      comment2.status === 201 && comment2.data.commentCount === 2, comment2.text);
    const comments = await host.call('GET',
      `/api/party/code/comments?code=${host.code}&codeId=${codeId1}`);
    check('Host', 'list comments -> both, in order, with senders',
      comments.status === 200 && comments.data.comments.length === 2 &&
      comments.data.comments[0].senderName === guests[1].name &&
      comments.data.comments[1].senderName === guests[0].name, comments.text);
    const emptyComment = await host.call('POST', '/api/party/code/comment', {
      code: host.code, codeId: codeId1, text: '   ',
    });
    check('Host', 'empty comment rejected (400)', emptyComment.status === 400);
    const ghostComment = await host.call('POST', '/api/party/code/comment', {
      code: host.code, codeId: 'no-such-id', text: 'হ্যালো',
    });
    check('Host', 'comment on missing code file -> 404', ghostComment.status === 404);

    // Code validation: empty, binary ext, oversize, path traversal, bad language, anon
    const emptyCode = await host.call('POST', '/api/party/code', {
      code: host.code, filename: 'empty.py', content: '  \n ',
    });
    check('Host', 'empty code rejected (400)', emptyCode.status === 400);
    const exeCode = await host.call('POST', '/api/party/code', {
      code: host.code, filename: 'evil.exe', content: 'MZ code',
    });
    check('Host', '.exe code file blocked (400)', exeCode.status === 400);
    const bigCode = await host.call('POST', '/api/party/code', {
      code: host.code, filename: 'big.py', content: 'x'.repeat(200 * 1024 + 1),
    });
    check('Host', 'code over 200 KB rejected (413)', bigCode.status === 413,
      `status=${bigCode.status}`);
    const badLang = await host.call('POST', '/api/party/code', {
      code: host.code, filename: 'a.py', language: 'cobol!!', content: 'x=1',
    });
    check('Host', 'unsupported language rejected (400)', badLang.status === 400);
    const anonCode = makeClient(server.base, 'AnonCode');
    const anonCreate = await anonCode.call('POST', '/api/party/code', {
      code: host.code, filename: 'a.py', content: 'x=1',
    }, false);
    check('Anon', 'create code without token -> 401', anonCreate.status === 401,
      `status=${anonCreate.status}`);

    // .html allowed as code text; download is text/plain attachment only.
    // Path in filename is sanitized to the basename.
    const htmlCode = '<h1>হ্যালো</h1><script>alert(1)</script>\n';
    const htmlUp = await guests[2].call('POST', '/api/party/code', {
      code: host.code, filename: '../../page.html', content: htmlCode,
    });
    check('Guest3', '.html code allowed, filename path sanitized to page.html, language=html',
      htmlUp.status === 201 && htmlUp.data.codeFile.filename === 'page.html' &&
      htmlUp.data.codeFile.language === 'html', htmlUp.text);
    const htmlId = htmlUp.data && htmlUp.data.codeFile.id;
    const dlCode = await fetch(
      `${server.base}/api/party/code/download?code=${host.code}&codeId=${htmlId}`,
      { headers: { 'x-token': host.token } });
    const dlCodeText = await dlCode.text();
    check('Host', 'code download: text/plain attachment + nosniff + CSP sandbox, bytes exact',
      dlCode.status === 200 && dlCodeText === htmlCode &&
      (dlCode.headers.get('content-type') || '').startsWith('text/plain') &&
      (dlCode.headers.get('content-disposition') || '').startsWith('attachment') &&
      dlCode.headers.get('x-content-type-options') === 'nosniff' &&
      dlCode.headers.get('content-security-policy') === 'sandbox',
      JSON.stringify([...dlCode.headers.entries()]));

    // ---- Every client sees everything ----
    for (const c of everyone) {
      const s = await c.state();
      const party = s.data && s.data.party;
      check(c.label, 'state -> 200', s.status === 200, `status=${s.status}`);
      if (!party) continue;
      check(c.label, 'member list 6/50 with host marked',
        party.memberCount === 6 && party.maxMembers === 50 &&
        party.members.length === 6 &&
        party.members.filter((m) => m.isHost).length === 1 &&
        party.members[0].name === host.name,
        JSON.stringify(party.members));
      const texts = party.shares.filter((x) => x.type === 'text');
      check(c.label, 'sees all 6 texts with sender names',
        texts.length === 6 &&
        everyone.every((e) => texts.some((t) => t.senderName === e.name && t.text.includes(e.name))),
        `texts=${texts.length}`);
      check(c.label, 'sees image + file shares with sender names',
        party.shares.some((x) => x.id === imageShareId && x.senderName === guests[0].name) &&
        party.shares.some((x) => x.id === fileShareId && x.senderName === guests[1].name));
      check(c.label, 'no member tokens leaked in state',
        !JSON.stringify(party).includes(host.token));
      check(c.label, 'state carries 3 code files + comments, no code body in poll',
        Array.isArray(party.codeFiles) && party.codeFiles.length === 3 &&
        party.codeFiles.find((f) => f.id === codeId1).commentCount === 2 &&
        party.codeFiles.find((f) => f.id === codeId1).comments.length === 2 &&
        !JSON.stringify(party.codeFiles).includes('def jog') &&
        party.shares.filter((x) => x.type === 'code').length === 3);
    }

    // ---- Downloads byte-compare ----
    const dlFile = await fetch(
      `${server.base}/api/party/download?code=${host.code}&shareId=${fileShareId}`,
      { headers: { 'x-token': guests[3].token } });
    const dlFileBytes = Buffer.from(await dlFile.arrayBuffer());
    check('Guest4', 'download Bangla file -> bytes identical',
      dlFile.status === 200 && dlFileBytes.equals(fileContent),
      `status=${dlFile.status} bytes=${dlFileBytes.length}/${fileContent.length}`);
    check('Guest4', 'download has nosniff + CSP sandbox headers',
      dlFile.headers.get('x-content-type-options') === 'nosniff' &&
      dlFile.headers.get('content-security-policy') === 'sandbox',
      JSON.stringify([...dlFile.headers.entries()]));
    check('Guest4', 'download filename header carries Bangla name (RFC5987)',
      (dlFile.headers.get('content-disposition') || '').includes(
        encodeURIComponent('আমার-ফাইল.txt')),
      dlFile.headers.get('content-disposition'));

    const dlImg = await fetch(
      `${server.base}/api/party/download?code=${host.code}&shareId=${imageShareId}&inline=1`,
      { headers: { 'x-token': host.token } });
    const dlImgBytes = Buffer.from(await dlImg.arrayBuffer());
    check('Host', 'preview image -> bytes identical',
      dlImg.status === 200 && dlImgBytes.equals(pngBytes), `status=${dlImg.status}`);

    // ---- Unauthenticated access denied ----
    const anon = makeClient(server.base, 'Anon');
    anon.code = host.code;
    const anonState = await anon.state();
    check('Anon', 'state without token -> 401', anonState.status === 401, `status=${anonState.status}`);

    // ---- Guest cannot end; guest leave + rejoin ----
    const guestEnd = await guests[0].call('POST', '/api/party/end', { code: host.code });
    check('Guest1', 'guest cannot end party (403)', guestEnd.status === 403, `status=${guestEnd.status}`);

    const left = await guests[4].call('POST', '/api/party/leave', { code: host.code });
    check('Guest5', 'leave -> 200', left.status === 200, `status=${left.status}`);
    const afterLeave = await host.state();
    check('Host', 'seats 5 after Guest5 leaves',
      afterLeave.data.party.memberCount === 5,
      `count=${afterLeave.data.party.memberCount}`);

    const rejoined = await guests[4].call('POST', '/api/party/join',
      { code: host.code, name: guests[4].name }, false);
    check('Guest5', 'rejoin into freed seat -> 200', rejoined.status === 200, `status=${rejoined.status}`);
    guests[4].token = rejoined.data && rejoined.data.token;
    const afterRejoin = await host.state();
    check('Host', 'seats back to 6 after rejoin',
      afterRejoin.data.party.memberCount === 6,
      `count=${afterRejoin.data.party.memberCount}`);

    // ---- Persistence: restart server, same data dir ----
    await stopServer(server.child);
    server = await startServer(dataDir);
    console.log(`\nRestarted test server: ${server.base} (same temp data dir)`);
    // Clients keep tokens; only the base URL changed
    for (const c of everyone) c.base = server.base; // keep code/token, new port
    const afterRestart = await host.state();
    check('Host', 'party survives server restart (disk persistence)',
      afterRestart.status === 200 &&
      afterRestart.data.party.code === host.code &&
      afterRestart.data.party.memberCount === 6 &&
      afterRestart.data.party.shares.length === 11 &&
      afterRestart.data.party.codeFiles.length === 3,
      `status=${afterRestart.status} shares=${afterRestart.data && afterRestart.data.party && afterRestart.data.party.shares.length}`);
    const dlAfterRestart = await fetch(
      `${server.base}/api/party/download?code=${host.code}&shareId=${fileShareId}`,
      { headers: { 'x-token': host.token } });
    const dlAfterBytes = Buffer.from(await dlAfterRestart.arrayBuffer());
    check('Host', 'uploaded file survives restart, bytes identical',
      dlAfterRestart.status === 200 && dlAfterBytes.equals(fileContent));
    const codeAfterRestart = await host.call('GET',
      `/api/party/code/get?code=${host.code}&codeId=${codeId1}`);
    check('Host', 'code file + comments survive restart, content identical',
      codeAfterRestart.status === 200 &&
      codeAfterRestart.data.codeFile.content === pyCode &&
      codeAfterRestart.data.codeFile.comments.length === 2, codeAfterRestart.text);

    // ---- Host ends party ----
    const ended = await host.call('POST', '/api/party/end', { code: host.code });
    check('Host', 'end party -> 200', ended.status === 200, `status=${ended.status}`);
    const hostAfterEnd = await host.state();
    check('Host', 'state after end -> 404', hostAfterEnd.status === 404, `status=${hostAfterEnd.status}`);
    const guestAfterEnd = await guests[0].state();
    check('Guest1', 'guest state after end -> 404', guestAfterEnd.status === 404, `status=${guestAfterEnd.status}`);
    const codeAfterEnd = await host.call('GET',
      `/api/party/code/get?code=${host.code}&codeId=${codeId1}`);
    check('Host', 'get code after party end -> 404', codeAfterEnd.status === 404,
      `status=${codeAfterEnd.status}`);
    const commentAfterEnd = await host.call('POST', '/api/party/code/comment', {
      code: host.code, codeId: codeId1, text: 'দেরি হয়ে গেছে',
    });
    check('Host', 'comment after party end -> 404', commentAfterEnd.status === 404,
      `status=${commentAfterEnd.status}`);
    // ---- Concurrent joins: all 8 racers get seats (cap 50) ----
    const host2 = makeClient(server.base, 'Host2');
    const created2 = await host2.call('POST', '/api/party/create',
      { name: 'হোস্ট দুই', email: 'host2@example.com' }, false);
    host2.code = created2.data.code; host2.token = created2.data.token;
    const racers = Array.from({ length: 8 }, (_, i) => makeClient(server.base, `Racer${i + 1}`));
    const results = await Promise.all(racers.map((r, i) =>
      r.call('POST', '/api/party/join', { code: host2.code, name: `রেসার ${i + 1}` }, false)));
    const joinedCount = results.filter((r) => r.status === 200).length;
    const blockedCount = results.filter((r) => r.status === 403).length;
    check('Race', '8 concurrent joins -> all 8 seated, none blocked',
      joinedCount === 8 && blockedCount === 0,
      `joined=${joinedCount} blocked=${blockedCount}`);
    const raceState = await host2.state();
    check('Race', 'party holds exactly 9 members after race',
      raceState.data.party.memberCount === 9,
      `count=${raceState.data.party.memberCount}`);
    await host2.call('POST', '/api/party/end', { code: host2.code });

    // ---- Regression: Deploy/QA fixes (HTTP) ----
    seventh.base = server.base; // server restarted on a new port above
    const reg = makeClient(server.base, 'RegHost');
    const regCreated = await reg.call('POST', '/api/party/create',
      { name: 'রিগ্রেশন হোস্ট', email: 'reg@example.com' }, false);
    reg.code = regCreated.data.code; reg.token = regCreated.data.token;
    reg.memberId = regCreated.data.memberId;
    check('Reg', 'create response carries config + expiresAt ~48h',
      regCreated.status === 201 &&
      regCreated.data.config.maxUploadBytes === 10 * 1024 * 1024 &&
      Math.abs(Date.parse(regCreated.data.party.expiresAt) - Date.now() - 48 * 3600 * 1000) < 60000,
      regCreated.text);

    // L3: Bangla-digit join code
    const banglaCode = reg.code.replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[d]);
    const bnGuest = makeClient(server.base, 'BanglaGuest');
    const bnJoined = await bnGuest.call('POST', '/api/party/join',
      { code: banglaCode, name: 'বাংলা অতিথি' }, false);
    check('Reg', 'join with Bangla-digit code -> 200', bnJoined.status === 200, bnJoined.text);
    bnGuest.code = reg.code; bnGuest.token = bnJoined.data && bnJoined.data.token;

    // M1/L1: blocked extensions
    for (const ext of ['svg', 'ps1', 'html', 'htm', 'js', 'jar', 'apk']) {
      const up = await reg.call('POST', '/api/party/upload', {
        code: reg.code, filename: `evil.${ext}`, mime: 'application/octet-stream',
        dataBase64: Buffer.from('x').toString('base64'),
      });
      check('Reg', `.${ext} upload blocked (400)`, up.status === 400, `status=${up.status}`);
    }

    // M2: bad MIME (CRLF injection + garbage)
    const crlfMime = await reg.call('POST', '/api/party/upload', {
      code: reg.code, filename: 'a.txt', mime: 'text/plain\r\nX-Evil: 1',
      dataBase64: Buffer.from('hi').toString('base64'),
    });
    check('Reg', 'CRLF mime rejected (400)', crlfMime.status === 400, `status=${crlfMime.status}`);
    const garbageMime = await reg.call('POST', '/api/party/upload', {
      code: reg.code, filename: 'a.txt', mime: 'not a mime!!',
      dataBase64: Buffer.from('hi').toString('base64'),
    });
    check('Reg', 'garbage mime rejected (400)', garbageMime.status === 400, `status=${garbageMime.status}`);

    // M2: MIME derived from extension, client text/html not trusted for .png
    const derived = await reg.call('POST', '/api/party/upload', {
      code: reg.code, filename: 'pic.png', mime: 'text/html', dataBase64: pngBase64,
    });
    check('Reg', 'png with client mime text/html stored as image/png',
      derived.status === 201 && derived.data.share.mime === 'image/png' &&
      derived.data.share.type === 'image', derived.text);
    const dlDerived = await fetch(
      `${server.base}/api/party/download?code=${reg.code}&shareId=${derived.data.share.id}&inline=1`,
      { headers: { 'x-token': reg.token } });
    await dlDerived.arrayBuffer();
    check('Reg', 'inline png preview: image/png + nosniff + CSP sandbox',
      dlDerived.status === 200 &&
      dlDerived.headers.get('content-type') === 'image/png' &&
      dlDerived.headers.get('x-content-type-options') === 'nosniff' &&
      dlDerived.headers.get('content-security-policy') === 'sandbox' &&
      (dlDerived.headers.get('content-disposition') || '').startsWith('inline'));

    // L2: strict base64
    for (const bad of ['!!!not-base64!!!', 'abc', 'aGVsbG8=\n', 'aGVsbG8']) {
      const up = await reg.call('POST', '/api/party/upload', {
        code: reg.code, filename: 'a.txt', mime: 'text/plain', dataBase64: bad,
      });
      check('Reg', `invalid base64 ${JSON.stringify(bad)} rejected (400)`,
        up.status === 400, `status=${up.status}`);
    }

    // M4: shares carry senderId
    const regState = await reg.state();
    check('Reg', 'state shares include senderId + senderName',
      regState.data.party.shares.length > 0 &&
      regState.data.party.shares.every((x) => x.senderId && x.senderName));

    // QA 2026-12-13: display-name collision — hand-sharing "x (2).py"
    // first, then "x.py" twice, must not yield two "x (2).py" files.
    for (const [fn, body] of [['x (2).py', 'a=1'], ['x.py', 'a=2'], ['x.py', 'a=3']]) {
      await reg.call('POST', '/api/party/code', { code: reg.code, filename: fn, content: body });
    }
    const regCodeList = await reg.call('GET', `/api/party/code/list?code=${reg.code}`);
    const regNames = regCodeList.data.codeFiles.map((f) => f.displayName);
    check('Reg', 'code display names unique party-wide (pre-seeded "x (2).py")',
      new Set(regNames.map((n) => n.toLowerCase())).size === regNames.length &&
      regNames.includes('x (3).py'), JSON.stringify(regNames));
    const dupDl = await fetch(
      `${server.base}/api/party/code/download?code=${reg.code}&codeId=${regCodeList.data.codeFiles[2].id}`,
      { headers: { 'x-token': reg.token } });
    await dupDl.text();
    check('Reg', 'duplicate code download filename is the distinct display name',
      (dupDl.headers.get('content-disposition') || '').includes(encodeURIComponent('x (3).py')),
      dupDl.headers.get('content-disposition'));

    // M3: 20 wrong joins rate-limit wrong codes, correct code still joins
    let wrongStatuses = [];
    for (let i = 0; i < 20; i++) {
      const w = await seventh.call('POST', '/api/party/join',
        { code: '000000', name: 'ভুল' }, false);
      wrongStatuses.push(w.status);
    }
    check('Reg', '20 wrong-code joins all 404', wrongStatuses.every((x) => x === 404),
      wrongStatuses.join(','));
    const correctAfterFails = await seventh.call('POST', '/api/party/join',
      { code: reg.code, name: 'সঠিক কোড' }, false);
    check('Reg', 'correct join succeeds despite IP failure limit',
      correctAfterFails.status === 200, `status=${correctAfterFails.status} ${correctAfterFails.text}`);
    const wrongAfterLimit = await seventh.call('POST', '/api/party/join',
      { code: '000000', name: 'ভুল' }, false);
    check('Reg', 'wrong code after limit -> 429', wrongAfterLimit.status === 429,
      `status=${wrongAfterLimit.status}`);
    await reg.call('POST', '/api/party/end', { code: reg.code });

    // ---- Regression: direct-core unit checks (short TTL / quotas) ----
    const { pathToFileURL } = require('node:url');
    const { createCore } = await import(pathToFileURL(path.join(ROOT, 'lib/core.mjs')).href);
    const { createMemoryStore } = await import(pathToFileURL(path.join(ROOT, 'lib/store-memory.mjs')).href);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    async function direct(core, method, p, body, token, ip = '10.0.0.1') {
      const out = await core.handle(method, p, {}, token ? { 'x-token': token } : {},
        body === undefined ? Buffer.alloc(0) : Buffer.from(JSON.stringify(body)), ip);
      let data = null;
      try { data = JSON.parse(out.body); } catch {}
      return { status: out.status, data, headers: out.headers };
    }
    async function directState(core, code, token) {
      const out = await core.handle('GET', '/api/party/state', { code },
        { 'x-token': token }, Buffer.alloc(0), '10.0.0.1');
      let data = null;
      try { data = JSON.parse(out.body); } catch {}
      return { status: out.status, data };
    }

    // H1: party TTL expiry + cleanup
    {
      const store = createMemoryStore();
      const core = createCore({ store, partyTtlMs: 60 });
      const c = await direct(core, 'POST', '/api/party/create', { name: 'H', email: 'h@e.com' });
      await sleep(90);
      const st = await directState(core, c.data.code, c.data.token);
      check('Unit', 'expired party state -> 404 with expiry message',
        st.status === 404 && /expired/i.test(st.data.error || ''), JSON.stringify(st.data));
      check('Unit', 'expired party cleaned from store',
        (await store.getParty(c.data.code)) === null);
      const j = await direct(core, 'POST', '/api/party/join', { code: c.data.code, name: 'G' });
      check('Unit', 'join expired party -> 404', j.status === 404, `status=${j.status}`);
    }

    // H1: idle guest seat reclaim + heartbeat keeps active guest
    {
      const core = createCore({ store: createMemoryStore(), guestIdleMs: 300 });
      const c = await direct(core, 'POST', '/api/party/create', { name: 'H', email: 'h@e.com' });
      const g = await direct(core, 'POST', '/api/party/join', { code: c.data.code, name: 'G' });
      await sleep(120);
      await directState(core, c.data.code, g.data.token); // heartbeat
      await sleep(120);
      await directState(core, c.data.code, g.data.token); // heartbeat
      const active = await directState(core, c.data.code, c.data.token);
      check('Unit', 'polling guest keeps seat past idle window (heartbeat)',
        active.data.party.memberCount === 2, `count=${active.data.party.memberCount}`);
      await sleep(420); // guest stops polling
      const reclaimed = await directState(core, c.data.code, c.data.token);
      check('Unit', 'idle guest seat reclaimed, host seat kept',
        reclaimed.data.party.memberCount === 1 &&
        reclaimed.data.party.members[0].isHost === true,
        `count=${reclaimed.data.party.memberCount}`);
      const guestAfter = await directState(core, c.data.code, g.data.token);
      check('Unit', 'reclaimed guest token -> 401', guestAfter.status === 401);
    }

    // H2: create-party rate limit per IP
    {
      const core = createCore({ store: createMemoryStore(), createLimitPerHour: 3 });
      const statuses = [];
      for (let i = 0; i < 4; i++) {
        const r = await direct(core, 'POST', '/api/party/create',
          { name: 'H', email: `h${i}@e.com` }, null, '10.9.9.9');
        statuses.push(r.status);
      }
      check('Unit', 'create limit: 3 ok then 429 (per IP)',
        statuses.join(',') === '201,201,201,429', statuses.join(','));
      const otherIp = await direct(core, 'POST', '/api/party/create',
        { name: 'H', email: 'other@e.com' }, null, '10.9.9.10');
      check('Unit', 'create limit does not block other IPs', otherIp.status === 201);
    }

    // H2: per-party share cap + total upload quota; D2: small/serverless limit
    {
      const core = createCore({
        store: createMemoryStore(), maxShares: 2,
        maxUploadBytes: 16, maxPartyUploadBytes: 20,
      });
      const c = await direct(core, 'POST', '/api/party/create', { name: 'H', email: 'h@e.com' });
      const m1 = await direct(core, 'POST', '/api/party/message', { code: c.data.code, text: 'one' }, c.data.token);
      const m2 = await direct(core, 'POST', '/api/party/message', { code: c.data.code, text: 'two' }, c.data.token);
      const m3 = await direct(core, 'POST', '/api/party/message', { code: c.data.code, text: 'three' }, c.data.token);
      check('Unit', 'share cap: 2 ok then 403 English',
        m1.status === 201 && m2.status === 201 && m3.status === 403 &&
        /sharing limit/i.test(m3.data.error || ''), `${m1.status},${m2.status},${m3.status}`);
    }
    {
      const core = createCore({
        store: createMemoryStore(), maxUploadBytes: 16, maxPartyUploadBytes: 20,
      });
      const c = await direct(core, 'POST', '/api/party/create', { name: 'H', email: 'h@e.com' });
      const up = (n) => direct(core, 'POST', '/api/party/upload', {
        code: c.data.code, filename: 'a.txt', mime: 'text/plain',
        dataBase64: Buffer.alloc(n, 65).toString('base64'),
      }, c.data.token);
      const tooBig = await up(17);
      check('Unit', 'per-file limit enforced (413)', tooBig.status === 413, `status=${tooBig.status}`);
      const first = await up(12);
      const overQuota = await up(12);
      check('Unit', 'party total-upload quota enforced (413 English)',
        first.status === 201 && overQuota.status === 413 &&
        /total storage limit/i.test(overQuota.data.error || ''),
        `${first.status},${overQuota.status}`);
      const cfgOut = await direct(core, 'GET', '/api/config');
      check('Unit', '/api/config reflects configured limits',
        cfgOut.data.config.maxUploadBytes === 16 && cfgOut.data.config.maxPartyUploadBytes === 20);
    }
    {
      const core = createCore({
        store: createMemoryStore(), maxUploadBytes: 3 * 1024 * 1024,
      });
      const cfgOut = await direct(core, 'GET', '/api/config');
      check('Unit', 'serverless config label is 3 MB/file, 500 MB party quota',
        cfgOut.data.config.maxUploadLabel === '3 MB' &&
        cfgOut.data.config.maxPartyUploadBytes === 500 * 1024 * 1024);
    }

    // Code-file caps: per-snippet bytes, files/party, comments/file
    {
      const core = createCore({
        store: createMemoryStore(), maxCodeBytes: 10,
        maxCodeFiles: 1, maxCommentsPerFile: 1,
      });
      const c = await direct(core, 'POST', '/api/party/create', { name: 'H', email: 'h@e.com' });
      const tooBig = await direct(core, 'POST', '/api/party/code',
        { code: c.data.code, filename: 'a.py', content: 'x'.repeat(11) }, c.data.token);
      check('Unit', 'code byte cap enforced (413 English)',
        tooBig.status === 413 && /code is too large/i.test(tooBig.data.error || ''));
      const ok = await direct(core, 'POST', '/api/party/code',
        { code: c.data.code, filename: 'a.py', content: 'x=1' }, c.data.token);
      const second = await direct(core, 'POST', '/api/party/code',
        { code: c.data.code, filename: 'b.py', content: 'y=2' }, c.data.token);
      check('Unit', 'code files-per-party cap enforced (403)',
        ok.status === 201 && second.status === 403, `${ok.status},${second.status}`);
      const cm1 = await direct(core, 'POST', '/api/party/code/comment',
        { code: c.data.code, codeId: ok.data.codeFile.id, text: 'এক' }, c.data.token);
      const cm2 = await direct(core, 'POST', '/api/party/code/comment',
        { code: c.data.code, codeId: ok.data.codeFile.id, text: 'দুই' }, c.data.token);
      check('Unit', 'comments-per-file cap enforced (403)',
        cm1.status === 201 && cm2.status === 403, `${cm1.status},${cm2.status}`);
      const cfgOut = await direct(core, 'GET', '/api/config');
      check('Unit', '/api/config reflects code caps',
        cfgOut.data.config.maxCodeBytes === 10 && cfgOut.data.config.maxCodeFiles === 1);
    }
    // Admin overview: disabled without env, 401 wrong, overview with correct
    {
      const TEST_ADMIN_PW = 'test-only-admin-pw'; // throwaway, test env only
      async function adminCall(core, pw, ip = '10.9.9.1') {
        const out = await core.handle('GET', '/api/admin/overview', {},
          pw === undefined ? {} : { 'x-admin-password': pw },
          Buffer.alloc(0), ip);
        let data = null;
        try { data = JSON.parse(out.body); } catch {}
        return { status: out.status, data };
      }
      // No password configured -> disabled 503 English
      const coreOff = createCore({ store: createMemoryStore() });
      const off = await adminCall(coreOff, TEST_ADMIN_PW);
      check('Admin', 'no ADMIN_PASSWORD set -> 503 disabled (English)',
        off.status === 503 && /ADMIN_PASSWORD/.test(off.data.error || ''),
        `status=${off.status}`);
      // Configured: host + 2 guests + a share, then overview
      const core = createCore({ store: createMemoryStore(), adminPassword: TEST_ADMIN_PW });
      const host = await direct(core, 'POST', '/api/party/create',
        { name: 'AdminHost', email: 'host@example.com' });
      await direct(core, 'POST', '/api/party/join', { code: host.data.code, name: 'GuestA' });
      await direct(core, 'POST', '/api/party/join', { code: host.data.code, name: 'GuestB' });
      await direct(core, 'POST', '/api/party/message',
        { code: host.data.code, text: 'admin test message' }, host.data.token);
      const wrong = await adminCall(core, 'wrong-password');
      check('Admin', 'wrong password -> 401 English',
        wrong.status === 401 && /Incorrect/i.test(wrong.data.error || ''), `status=${wrong.status}`);
      const noPw = await adminCall(core, undefined);
      check('Admin', 'missing password header -> 401', noPw.status === 401,
        `status=${noPw.status}`);
      const okRes = await adminCall(core, TEST_ADMIN_PW);
      const party = okRes.data && okRes.data.parties &&
        okRes.data.parties.find((x) => x.code === host.data.code);
      check('Admin', 'correct password -> overview shows party + host + guests',
        okRes.status === 200 && !!party && party.memberCount === 3 &&
        party.members.some((m) => m.name === 'AdminHost' && m.role === 'host') &&
        party.members.some((m) => m.name === 'GuestA' && m.role === 'guest') &&
        party.members.some((m) => m.name === 'GuestB' && m.role === 'guest'),
        `status=${okRes.status}`);
      check('Admin', 'overview has totals + recent activity, no tokens leaked',
        !!okRes.data && okRes.data.totals.parties >= 1 &&
        okRes.data.totals.members >= 3 &&
        Array.isArray(okRes.data.recentActivity) &&
        okRes.data.recentActivity.some((a) => a.senderName === 'AdminHost') &&
        !JSON.stringify(okRes.data).includes(host.data.token));
      // Rate limit: 10 failed attempts from one IP -> 429
      let last = null;
      for (let i = 0; i < 11; i++) last = await adminCall(core, 'nope', '10.9.9.2');
      check('Admin', 'repeated wrong passwords rate-limited (429)',
        last.status === 429, `status=${last.status}`);
      // configFromEnv passes ADMIN_PASSWORD through (name only checked)
      const { configFromEnv } = await import('./lib/core.mjs');
      check('Admin', 'configFromEnv reads ADMIN_PASSWORD env name',
        configFromEnv({ ADMIN_PASSWORD: TEST_ADMIN_PW }).adminPassword === TEST_ADMIN_PW &&
        configFromEnv({}).adminPassword === undefined);
    }

    // Firestore adapter (mocked Google + Firestore REST, no real credentials)
    {
      const { runFirestoreTests } = await import('./test-firestore.mjs');
      await runFirestoreTests(check);
    }
  } finally {
    await stopServer(server.child);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }

  console.log(`\n===== TOTAL: ${passed} passed, ${failed} failed =====`);
  if (failed) {
    console.log('Failures:');
    for (const f of failures) console.log(' - ' + f);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Test crashed:', err);
  process.exit(1);
});
