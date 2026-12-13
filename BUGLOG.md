# BUGLOG — PartyShare Core

Bugs found while building/testing, and how they were fixed.
(Started during the first build; entries added as testing finds them.)

## Known limits (not bugs — honest scope)
- Serverless (Netlify/Vercel) uses in-memory storage: parties can vanish on
  instance restart / across instances. Demo/short sessions only; production
  needs a Firebase/Supabase store adapter (see README).
- Upload limit is platform-honest: 10 MB local, 3 MB on Netlify/Vercel
  (base64 JSON path; Vercel body cap 4.5 MB ≈ 3.3 MB file, Netlify 6 MB
  ≈ 4.4 MB file). UI label comes from `/api/config`. 500 MB needs
  Firebase Storage later.
- Parties expire 24 h after creation (auto-deleted with files); guest seats
  are reclaimed after 30 min without polling (host seat never reclaimed).
- Feed re-renders fully on each 2 s poll (L5, known): scroll position is
  preserved and previews are cached, but the feed DOM is rebuilt rather
  than diffed. Left as-is to avoid risky changes; revisit if the feed
  grows large (share cap is 200/party).
- Live updates are ~2s polling (works on serverless), not WebSocket/SSE.
- Live Netlify/Vercel deploys were NOT performed during this build; adapters
  follow each platform's documented function format and share the tested core,
  but the first real deploy should be smoke-tested (create → join from a
  second phone → share text/image/file).

## Bugs found & fixed during this build

1. **Test harness lost client identity after server restart** (found by test run:
   75 passed / 4 failed). `test-agents.js` replaced each client's `call/state`
   with a fresh client's closures, which carried `code/token = null`, so state
   after restart returned 400/401 even though the party and file had persisted
   (direct download with the host token passed). Fixed: clients keep their
   code/token and only their `base` URL changes on restart. Re-run: all pass.
   This was a test bug, not an app bug — but it is exactly why the restart
   check exists.

2. **Concurrent join/upload race** (found by code review). `getParty` returns a
   clone; two phones joining at the same instant could both pass the seat check
   or overwrite each other's save. Fixed: `lib/core.mjs` serializes all POST
   mutations through a queue. Regression test added: 8 concurrent joins ->
   exactly 5 seated, 3 blocked, party holds exactly 6.

3. **One failed poll kicked the user out of the party** (review). Any state
   error cleared the session and redirected home, including a transient
   network hiccup. Fixed: API errors now carry HTTP status; party page only
   exits on 401/404 (party ended / not a member) and keeps polling otherwise.

4. **Feed scroll reset every 2 seconds** (review). Poll re-render replaced the
   feed HTML, losing scroll position while reading older shares. Fixed:
   preserve `scrollTop` when the share count is unchanged; jump to bottom
   only when a new share arrives.

5. **Back-to-home stranded the session** (review). Going home left no way back
   into the room except typing `/party.html`. Fixed: home shows a
   "চলমান পার্টিতে ফিরুন (কোড: …)" resume link when a session exists.

## Verification performed
- `node --check` on every JS/MJS file: all OK.
- `node test-agents.js`: **81 passed, 0 failed** (run twice). Covers static
  pages, wrong code, host create, Guest1–5 join with distinct tokens, 7th
  blocked with Bengali message, all 6 share text, image share, Bangla-filename
  file share, `.exe` blocked, every client sees all shares + sender names +
  6/6 members + host marked, no token leakage, download/preview byte-compare,
  RFC 5987 Bangla filename, unauthenticated 401, guest cannot end, leave ->
  5/6 -> rejoin -> 6/6, server restart persistence (party + file bytes),
  host end -> 404 for host and guest, concurrent-join race.
- Manual curl: `GET /` 200, `GET /party.html` 200, `GET /?code=123456` 200.
- Netlify + Vercel adapters simulated directly in Node (create/join/state,
  including Netlify redirect path and Vercel `__path` rewrite): all OK.
  This is NOT a live deploy — see known limits above.

## Deploy + QA fixes (2026-12-13)

Deploy Agent + QA Agent findings, all fixed and regression-tested:

- **D1** `netlify.toml` forced `/api/*` redirect removed — it conflicted with
  the function's `config.path = '/api/*'` (function only exists at its custom
  path). Comment in the toml warns against re-adding it.
- **D2** False "10 MB" claim on serverless: core now takes `maxUploadBytes` /
  `maxPartyUploadBytes` options (env via `configFromEnv`, caps can only be
  lowered); local = 10 MB / 100 MB per party, Netlify + Vercel = 3 MB / 30 MB.
  New `GET /api/config`; create/join/state also carry `config`; UI labels
  (home + party room) render the real limit dynamically.
- **D3** README: Netlify drag-drop labelled "static preview only, API will
  not work"; CLI steps include `netlify login` + `init`/`link`; base/root
  directory + blank build command + smoke test documented for both
  platforms. `.gitignore` now has `.env.*` + `!.env.example`.
- **H1** Ghost seats / immortal parties: 24 h party TTL (configurable) —
  expired party returns 404 with a Bengali expiry message and is deleted
  with its files. State polling is a heartbeat (`lastSeen`, throttled
  writes); guests idle > 30 min lose their seat, host never does. Party
  expiry shown in the room UI.
- **H2** Quotas: create-party 10/hour/IP (429), max 200 shares/party (403),
  per-party total upload bytes 100 MB local / 30 MB serverless (413) — all
  with clear Bengali errors.
- **M1** SVG/MIME XSS: `.svg` upload blocked; all downloads carry
  `X-Content-Type-Options: nosniff` + `Content-Security-Policy: sandbox`;
  inline preview only for png/jpg/gif/webp. Serve-time type is re-derived,
  so even legacy stored shares can't be served as active content.
- **M2** Client MIME validated against a strict pattern (CRLF/garbage →
  400); stored/served Content-Type derived from an extension allowlist
  instead of trusting the client (e.g. `pic.png` sent as `text/html` is
  stored and served as `image/png`).
- **M3** Join rate limit counts failed joins only, and code validity is
  checked first: a correct code with a free seat joins even if the IP is
  failure-limited (shared NAT); wrong-code guessing still gets 429.
- **M4** Files panel groups by `senderId` (display name from the share),
  so two members with the same name no longer merge. State shares already
  carried `senderId`; now regression-checked.
- **L1** Also blocked: `.ps1 .html .htm .js .jar .apk` (plus `.svg` from M1).
- **L2** Strict canonical base64 validation; invalid → 400.
- **L3** Bangla digits ০-৯ normalized to 0-9 in join codes, server +
  frontend input/invite handling.
- **L4** File/image inputs have `multiple`; upload loop already handled
  multi-select (drag-drop too). Image picker restricted to previewable
  types (png/jpeg/gif/webp).
- **L5** Feed full re-render per poll: left as-is (known limit, see above).
- **L6** Already documented limits (serverless in-memory storage etc.)
  remain as documented in README.

### Verification (2026-12-13)
- `node --check` on every JS/MJS file: all OK.
- `node test-agents.js`: **118 passed, 0 failed** (was 81; +37 regression
  checks: dynamic label + `/api/config`, download security headers,
  Bangla-digit join, 7 blocked extensions, CRLF/garbage MIME, MIME
  derivation + inline-preview headers, 4 invalid-base64 cases, senderId in
  state, 20 wrong joins → correct join OK → wrong join 429, and direct-core
  unit checks for TTL expiry + cleanup, heartbeat vs idle-seat reclaim,
  create rate limit per IP, share cap, per-file + party-total quotas,
  serverless 3 MB/30 MB config).
- Netlify + Vercel adapters simulated directly in Node: `/api/config`
  reports 3 MB / 30 MB, create/join/state work through each adapter's path
  handling. Still NOT a live deploy — first real deploy needs the README
  smoke test.
- No ZIP made (per instructions).

## Redesign: WhatsApp-like session + code files/comments (2026-12-13)

Design unified with the original app (`partyshare-app`): purple `#6d28d9` /
pink `#db2777` gradient, icon-rich cards, chips, Bengali gradient hero.
Party room rebuilt as a chat session: top bar (big code + copy, avatar
stack, member count, leave/end), bubbles (own right, purple gradient;
others left, white, avatar+name+time), bottom composer (text/Enter/paste,
image, file, `</> কোড` button), members panel + files/code side panel
(desktop) / চ্যাট-সদস্য-ফাইল/কোড tabs (mobile). New: code files with
per-file comment/debug threads.

### Bugs/risks found while building & fixed
- **Duplicate code filename would collide**: two members sharing `main.py`
  must never overwrite each other. Each code file gets its own id; the
  display name gets a suffix (`main (2).py`) with sharer+time shown.
  Regression-tested (original content unchanged after duplicate).
- **Code body in 2s polling state would bloat every poll** (200 KB ×
  files). State/list carry metadata + comments only; the viewer fetches
  the body once via `/api/party/code/get`. Test asserts no code body in
  state. Comments still replicate live through polling.
- **Poll re-render would clobber the comment draft / yank chat scroll**:
  comment list repaints only when its signature (file + count + last id)
  changes, and the comment input lives outside the re-rendered list;
  chat auto-scrolls only on first load or when already near the bottom.
- **`.html`/`.js` code must never render**: allowed as code text, but the
  viewer inserts code via `textContent` only (XSS-safe, no highlighting)
  and download is always `text/plain` attachment + nosniff + CSP sandbox.
  Binary extensions (`.exe .dll .msi .jar .apk …`) are blocked for code.
- **Filename path traversal / illegal chars**: `../../page.html` is
  sanitized to `page.html`; `<>:"|?*` and control chars are stripped in
  `safeFilename` (also benefits regular uploads). Regression-tested.
- **Mobile top bar / composer overflow at ~360px**: avatar stack hidden
  on mobile (count is in the সদস্য tab), composer icon buttons shrink;
  `box-sizing: border-box`, `min-width: 0`, `overflow-x: hidden` throughout.

### Verification (2026-12-13, redesign)
- `node --check` on every JS/MJS file: all OK.
- `node test-agents.js`: **151 passed, 0 failed** (was 118; +33: design
  static checks, code create/auto-language/duplicate-suffix/get/list,
  comments add/list/empty/missing, empty/binary/oversize/bad-language/
  anon code rejection, `.html` code + path sanitization + text/plain
  download headers, code+comments in state without body, restart
  persistence of code+comments, code/comment after party end → 404,
  unit caps for code bytes/files/comments).
- Manual curl against `node server.js`: `/`, `/party.html`, CSS 200;
  create → join → share `main.py` → comment → list → download
  (`text/plain`, attachment, nosniff, CSP sandbox) → state: all correct.
- Netlify + Vercel adapters simulated in Node: create/code/comment/list
  work through each adapter; `/api/config` reports 3 MB upload / 200 KB
  code on serverless. Still NOT a live deploy — smoke-test first deploy.
- No ZIP made, old `partyshare-app/` untouched (per instructions).

### Deploy verification (2026-12-13, code/comment feature)
- Netlify (`config.path=/api/*`) and Vercel (`vercel.json` rewrite
  `/api/:path*` → `/api/index?__path=/api/:path*`, `bodyParser:false`)
  adapters simulated in Node, 26/26 checks PASS per platform flow:
  `/api/config` (3 MB upload / 200 KB code), create party, share `.html`
  code file, comment, code list (no body), comments, get, download
  headers (`text/plain` attachment + nosniff + CSP sandbox + length),
  oversize code → 413, anonymous list → 401.
- Doc fixes only (no core logic change): README Netlify/Vercel smoke
  tests now include code share + comment + code download; `.env.example`
  notes `MAX_CODE_KB` raising is bounded by the serverless body ceiling;
  `package.json` description mentions code sharing/comments.
- Still NOT a live deploy: first real Netlify/Vercel deploy must run the
  README smoke test (in-memory store, demo/short sessions only).

## QA adversarial pass (2026-12-13)

Fresh-party adversarial probes (XSS/Bangla/emoji/50k-char line, limits,
auth, ended party, mobile CSS static checks): 66 PASS / 1 FAIL, then fixed.

- **Display-name collision (medium-low, confusion not data loss)**:
  hand-sharing `x (2).py` first, then `x.py` twice, produced two distinct
  files (distinct ids, no overwrite) both displayed as `x (2).py` —
  indistinguishable in viewer tabs/list, and downloads overwrote each
  other locally. Suffix was computed from the same-filename count only.
  Fixed: display name is now unique party-wide (case-insensitive, suffix
  increments past any taken name, including a hand-shared name colliding
  with a later duplicate). Code download `Content-Disposition` and the
  viewer's blob download now use the display name (`main (2).py`), not
  the raw filename. Regression checks added to `test-agents.js`.
- **Mobile top bar could wrap at ~320–360px (low, static analysis)**:
  back + code pill + leave/end estimated wider than the content box;
  `.party-layout` height assumes the 62px header, so a wrapped second
  row would push the composer below the fold. Fixed in the ≤860px block:
  `flex-wrap: nowrap`, tighter padding/gap, smaller code value/copy
  button. Not visually verified in a real browser — check on a phone.
- Everything else held: `<script>`/`<img onerror>` in code, comments,
  member names and `.html` code stay inert (viewer `textContent`,
  `esc()` in innerHTML paths, download always `text/plain` attachment +
  nosniff + CSP sandbox); Bangla/emoji/very-long-line content round-trips
  byte-exact and stays out of the 2s state poll; empty/whitespace code,
  >200 KB (incl. UTF-8-byte oversize via Bangla), `.exe/.EXE/.dll/.py.exe`,
  null byte rejected, exactly-200 KB accepted; 7th member 403, wrong code
  404, fake/cross-party/no token 401 (incl. code download), empty/2001-char
  comment 400, 2000-char accepted, comment/code/join after party end 404.
- Verification after fix: adversarial probes re-run on a fresh server
  (PORT=3211, temp data; live 3210 party untouched) **67 PASS / 0 FAIL**;
  `node test-agents.js` **153 passed, 0 failed** (was 151; +2 regression
  checks above). Note: the already-running 3210 server still serves the
  pre-fix code until restarted.

## Admin panel + deploy prep (2026-12-13)

- Added owner-only admin overview: `GET /api/admin/overview` guarded by
  `ADMIN_PASSWORD` env var (server-side only; timing-safe digest compare;
  unset = 503 Bengali "panel disabled"; wrong = 401; 10 failed attempts
  per IP per 10 min = 429). Returns parties (code/created/expires/
  member+share+code counts), members (name/email/role/joined/lastSeen/
  online), totals and recent activity (joins/shares/comments). Member
  tokens are never included (test asserts no token in payload).
- New `public/admin.html` + `public/js/admin.js`: password kept only in
  page memory (no storage), Bengali UI in existing design, refresh button.
- Store interface gained `listParties()` (memory + disk adapters), so the
  admin overview works identically local / Netlify / Vercel via core.
- `.gitignore` hardened: `.env`, `.env.local`, `.env.*` (except
  `.env.example`), `node_modules/`, `data/`, `uploads/`, `.vercel/`,
  `.netlify/`, `*.log`. Secret scan of the tree: no matches.
- Database NOT connected/faked: README + `.env.example` document the exact
  env var names for Firebase (`FIREBASE_PROJECT_ID`,
  `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY`) or MongoDB
  (`MONGODB_URI`); deploy stays in-memory until an adapter is wired.
- Tests: +9 checks (admin disabled/wrong/missing/correct/overview/no-token
  leak/rate-limit/env-name + admin static files).
  `node test-agents.js` **162 passed, 0 failed** (was 153).

## 2026-12-13 — Firebase Firestore storage adapter

- Chosen over MongoDB Atlas: free Spark 1 GiB + 50k reads/20k writes/day
  + 50k MAU vs Atlas M0 512 MB.
- New `lib/store-firestore.mjs` (zero deps: fetch + node:crypto):
  service-account RS256 JWT -> OAuth2 token (cached, refreshed 60 s
  early, one retry on 401), Firestore REST. `parties/{code}` holds the
  serialized party state (~900 KB guard under the 1 MiB doc cap ->
  Bengali 413 via core `userMessage`); uploaded files chunked into
  `partyshare_files/{fileId}__{i}` base64 docs (~600 KB raw each).
- `selectStore(env, fallback)`: all three `FIREBASE_*` vars set ->
  Firestore, else memory (serverless) / disk (local). Logs store kind
  only, never values. Wired into Vercel, Netlify and local adapters.
- `FIREBASE_PRIVATE_KEY` normalization: literal `\n` sequences and
  surrounding quotes from env UIs are handled.
- Tests: new `test-firestore.mjs` (mocked token endpoint verifying the
  JWT signature + fake Firestore REST; throwaway RSA keypair, no real
  credentials) run by `test-agents.js`: create/join/message/code/
  comment, cold-start read-back, 700 KB chunked upload/download
  byte-identical, admin overview, token caching, oversized-state error,
  end-party cleanup.

## 2026-12-13 — Dashboard upgrade: 50 members, 48h, folders, 500MB quota, ATS

- Member cap 6 -> 50 (51st blocked, Bengali message), party TTL 24h -> 48h
  (parties created under the old rule are extended to 48h from creation),
  idle seat reclaim OFF by default (next-day join by code keeps working;
  `GUEST_IDLE_*` can re-enable). Shares cap 200 -> 1000, code files
  100 -> 500, folders max 100.
- Storage quota: 500 MB aggregate per party (files + code + text +
  comments), enforced server-side, shown as a meter in the files panel.
  Honest limit: per-file cap unchanged (3 MB serverless / 10 MB local);
  no chunked upload, so a single 500 MB file is NOT possible.
- Folders/workspace: create/rename/delete (host or creator), assign at
  upload/code-create, move existing items, All/Unfiled/folder filter with
  counts, persisted server-side for all members; deleting a folder keeps
  contents as unfiled. Legacy parties without a folders field load fine.
- Code content moved out of the party document into the file store
  (`code-<id>`, chunked in Firestore) so 50 practice codes cannot blow
  the ~900 KB party-doc cap; legacy inline content still readable;
  party end/expiry deletes code content too.
- UI: original soft-dashboard redesign (pastel, squircle icon tiles,
  skeuomorphic pressable CTAs, stat cards), Hind Siliguri actually loaded
  (cosmetic only; fallback works offline), prettier bubbles/composer,
  avatar stack capped at 5 +N, expiry countdown, mobile bottom
  navigation, bottom-sheet modals, render-signature guard so the 2s poll
  no longer rebuilds DOM/focus when nothing changed.
- CV ATS Checker on home: deterministic rule-based score (contact,
  sections, job-keyword match, achievements, length, formatting),
  matched/missing keywords, suggestions; paste CV + job or .txt upload;
  runs fully in the browser, no AI claim. 31 earlier tool ideas listed
  as non-interactive Coming Soon cards (first 31 of the old 33-tool
  registry; Image Resize + Watermark Remover omitted).
- Tests: test-agents updated for new limits (179 passed), new
  test-upgrade.js (47 passed: 50/51 cap, 48h + next-day + expiry cleanup,
  quota override, folders CRUD/move/filter/50 codes, legacy party, ATS,
  tools count). Local server smoke verified. No headless browser in this
  environment, so no screenshot pass — visual check still owed by eye.
- Heartbeat write throttle raised to 2 min/member (admin online window
  3 min) so a 50-member party polling every 2s does not burn Firestore
  free writes; reads still scale with pollers (50k/day free).

## 2026-12-13 Uiverse-inspired polish + no-pink palette
- Pink/magenta removed everywhere; indigo/teal/mint/amber on soft neutral.
- Animated Share Party logo, staggered entrances, chat msg-new entrance,
  button shine/press, input glow, glass-lift cards, composer halo,
  spring toast, copy feedback, loading spinner/skeleton, ATS count-up.
- Reviewer fixes: code textarea dark-on-focus, press-beats-hover,
  shine scoped to primary/mint, nested-target parents don't shift,
  message animation only on genuinely new shares, reduced-motion final.

## 2026-12-13 English-first copy + text motion
- User feedback: Bangla main copy did not fit the interface. Headings,
  buttons, labels, nav, party room, folders/code, ATS/tools, admin,
  toasts and backend error messages are now polished English; English
  numerals/times in UI. One small Bangla hero hint remains; Bangla-digit
  party-code input and Bangla user messages/names still work (Hind
  Siliguri kept as fallback).
- Text animation: hero line reveal + gradient sheen, IntersectionObserver
  scroll-reveal (once, staggered) for sections/cards, stat count-up on
  view. Progressive enhancement: content visible by default, reveal only
  armed by JS, fully disabled under prefers-reduced-motion.

## 2026-12-13 Splash intro + refined logo/icons
- Home splash: animated Share Party logo/wordmark, tagline "One code.
  Your whole class, connected.", small Bangla hint, progress bar + dots,
  ~1.6s timer, click/key skips, once per browser session
  (sessionStorage), no-JS never sees it, reduced-motion = 350ms static.
  Hero entrance held until splash lifts.
- Logo mark redesigned as original inline SVG (connected share nodes,
  indigo/blue/teal gradient, amber node) in splash/topbar/party header;
  public/favicon.svg added. Card/file/code/folder/ATS icons unified as
  original inline SVG (no downloads, no hotlinks, no license needed)
  with soft gradient tiles.
