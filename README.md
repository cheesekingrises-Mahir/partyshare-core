# PartyShare Core

একটাই ফিচার, ঠিকমতো করা: হোস্ট নাম+ইমেইল দিয়ে পার্টি খুললে **৬-সংখ্যার কোড** পায়,
আরও **৪৯ জন** সেই কোড+নাম দিয়ে জয়েন করে (মোট **৫০ জন**), সবাই **লেখা, ছবি, ফাইল ও কোড ফাইল**
**ফোল্ডারে সাজিয়ে** লাইভ শেয়ার করে — সবার স্ক্রিনে প্রেরকের নাম ও সময়সহ। কোড ফাইলে **কমেন্ট/ডিবাগ** থ্রেডও আছে।
পার্টি **৪৮ ঘণ্টা** থাকে: আজ রাতে সেভ করে কাল সকালে একই কোডে সব পাওয়া যায়। মোট **৫০০ MB** জায়গা।
৫১তম জনকে স্পষ্ট বাংলা বার্তা দিয়ে আটকানো হয়। হোমে **CV ATS Checker** (ব্রাউজারেই চলে) + ৩১টি টুল Coming Soon।
বাংলা সংখ্যায় (০-৯) কোড লিখলেও জয়েন হয়।

One feature only, done properly: host opens a party with name+email and gets a **6-digit code**;
**49 more people** join with code+name (**50 total**); everyone shares **text, images, files and
code files in folders** live to every screen with sender name + time, with a **comment/debug thread per code file**.
Parties live **48 hours** (save tonight, reopen tomorrow with the same code) with a **500 MB** aggregate quota.
The 51st person is blocked with a clear Bengali message. Home also has a working **CV ATS Checker**
(runs fully in the browser) + 31 Coming Soon tools.
Join codes typed in Bangla digits (০-৯) are normalized automatically.

- পেমেন্ট নেই। PDF টুলগুলো Coming Soon (কার্ডে ক্লিক করা যায় না)। / No payment. PDF tools are Coming Soon (non-interactive cards).
- ডিজাইন মূল PartyShare অ্যাপের ভাষায়: বেগুনি `#6d28d9` / গোলাপি `#db2777` গ্র্যাডিয়েন্ট,
  আইকন-সমৃদ্ধ কার্ড, চিপস, বাংলা হিরো; পার্টি রুম WhatsApp-এর মতো চ্যাট সেশন।
  Design unified with the original app (purple/pink gradient, icon cards, chips, Bengali hero);
  the party room is a WhatsApp-like chat session (bubbles, composer, members + files/code panels).
- Zero dependencies. Vanilla HTML/CSS/JS + Node built-ins. Fonts (Hind Siliguri /
  Plus Jakarta Sans / JetBrains Mono) load from Google Fonts as a cosmetic
  enhancement only — every control works with fonts blocked (system fallback).

## সীমা / Limits (real, per platform)

আপলোড base64 JSON দিয়ে যায় (+33%), তাই প্ল্যাটফর্মের body-size সিলিংই আসল সীমা।
UI-র লেবেল সার্ভারের `/api/config` থেকে আসে — যেখানে যতটুকু সত্যি, লেবেলে ততটুকুই দেখায়।

Uploads travel as base64 JSON (+33%), so each platform's request-body ceiling is the real limit.
The UI label is driven by the server's `/api/config`, so it always shows the true limit.

| | Local `node server.js` | Netlify | Vercel |
|---|---|---|---|
| Platform body ceiling | — (own server) | ~6 MB | 4.5 MB |
| Max file (base64 math) | — | ~4.4 MB | ~3.3 MB |
| **Configured per-file limit** | **10 MB** | **3 MB** | **3 MB** |
| Per-party aggregate quota (files+code+text) | 500 MB | 500 MB | 500 MB |
| Shares per party | 1000 | 1000 | 1000 |
| Code file size | 200 KB text each, 500 files/party, 200 comments/file, 100 folders | same | same |
| Party lifetime | 48 h from creation, then auto-deleted (files too) | same | same |
| Idle guest seat | kept until expiry (next-day use); reclaim only if GUEST_IDLE_* set | same | same |
| Party creation | 10 / hour / IP | same | same |
| Failed joins | 20 / 10 min / IP → wrong codes get 429; **a correct code with a free seat still joins** (shared-NAT friendly) | same | same |

**সৎ হিসাব:** ৫০০ MB হলো পার্টির **মোট** জায়গা (অনেক ফাইল মিলিয়ে)। একটা ফাইল এখনো
per-file সীমায় আটকানো (Vercel/Netlify 3 MB, লোকাল 10 MB) — chunked upload এখনো নেই,
তাই একক ৫০০ MB ফাইল যাবে না; বড় ফাইল ভাগ করে পাঠাতে হবে। Firestore ফ্রি প্ল্যানে
মোট 1 GiB storage, তাই কয়েকটা পূর্ণ পার্টিতেই ফ্রি কোটা শেষ হতে পারে।
**Honest math:** 500 MB is the party **aggregate**. A single file is still per-file capped
(3 MB serverless / 10 MB local); no chunked upload yet. Firestore free tier is 1 GiB total.

Optional env overrides (see `.env.example`): `MAX_UPLOAD_MB`, `MAX_PARTY_UPLOAD_MB`,
`MAX_MEMBERS`, `MAX_SHARES`, `PARTY_TTL_HOURS`, `GUEST_IDLE_MINUTES`, `CREATE_LIMIT_PER_HOUR`, `MAX_FOLDERS`,
`MAX_CODE_KB`, `MAX_CODE_FILES`, `MAX_COMMENTS_PER_FILE`.
On serverless, env can only **lower** the upload caps, never raise them past the platform ceiling.

## লোকালি চালানো / Run locally

```bash
node server.js
# http://localhost:3000
```

লোকালে ডেটা ডিস্কে থাকে: `data/db.json` + `data/uploads/` — সার্ভার রিস্টার্ট হলেও পার্টি থাকে
(তবে ৪৮ ঘণ্টার মেয়াদ শেষ হলে পার্টি মুছে যায়)।
Locally data persists on disk (`data/db.json` + `data/uploads/`), surviving restarts
(until the 48 h party TTL expires).

টেস্ট / Test (Host + guests, downloads, code files + comments incl.
duplicate names/.html-as-text/oversize, leave/rejoin, restart persistence, host end,
concurrent joins, plus Deploy/QA regressions: Bangla-digit join, blocked
extensions, bad MIME/base64, rate-limit behaviour, TTL/idle-reclaim/quotas):

```bash
node test-agents.js    # multi-agent E2E + regressions + mocked Firestore
node test-upgrade.js   # 50 cap, 48h/next-day, quota, folders, ATS, tools count
```


## ইন্টারফেস / Interface (how to use & test by hand)

1. `node server.js` → http://localhost:3000 — হোস্ট পার্টি খুলুন, কোড কপি করুন।
2. অন্য ব্রাউজার/ফোনে কোড+নাম দিয়ে জয়েন করুন (বাংলা সংখ্যাও চলবে)।
3. **চ্যাট**: নিচের কম্পোজারে লিখে Enter; 📷 ছবি / 📎 ফাইল বাটন, ড্র্যাগ-ড্রপ বা পেস্টও চলবে।
   নিজের মেসেজ ডানদিকে বেগুনি বাবল, অন্যের বাঁদিকে সাদা বাবল (অ্যাভাটার+নাম+সময়)।
4. **কোড**: কম্পোজারের `</> কোড` বাটন → ফাইলের নাম (যেমন `main.py`), ভাষা Auto/বেছে নিন,
   কোড পেস্ট করে শেয়ার করুন। চ্যাটে কোড কার্ড আসবে; ডান প্যানেলের **কোড ফাইল** ট্যাবেও থাকবে।
   একই নামে আবার শেয়ার করলে আগেরটা মুছবে না — `main (2).py` হয়ে আলাদা থাকবে।
5. কোড কার্ডে ক্লিক → ভিউয়ার (লাইন নম্বরসহ, কপি/ডাউনলোড বাটন)। উপরের ফাইল ট্যাবে
   ক্লিক করে অন্য কোড ফাইলে যাওয়া যায়। নিচে **কমেন্ট/ডিবাগ** — কমেন্ট সবার স্ক্রিনে
   লাইভ (~২ সেকেন্ড polling) আসে, সাধারণ চ্যাটও চলতে থাকে।
6. **ফোল্ডার**: ফাইল/কোড প্যানেলের উপরে ফোল্ডার চিপ (সব / ফোল্ডার ছাড়া / নিজের ফোল্ডার)
   + স্টোরেজ মিটার (ব্যবহৃত/৫০০ MB/বাকি)। ফোল্ডার বেছে রেখে আপলোড করলে ফাইল সেখানেই
   যাবে; কোড ডায়ালগেও ফোল্ডার বেছে নেওয়া যায়; প্রতিটি ফাইল/কোডের পাশের ড্রপডাউনে
   অন্য ফোল্ডারে সরানো যায়। ফোল্ডার মুছলে ভিতরের জিনিস মুছে না — ফোল্ডার ছাড়া হয়ে যায়।
7. মোবাইলে নিচে **চ্যাট / সদস্য / ফাইল-কোড** বটম নেভিগেশন; ডেস্কটপে তিন প্যানেল পাশাপাশি
   (সদস্য | চ্যাট | ফাইল/কোড)। উপরের বারে বড় কোড+কপি, সদস্য সংখ্যা, ছাড়ুন/শেষ করুন।

Manual test: create → join from a second browser → chat, image, file →
`</> কোড` share `main.py` → open it, comment from the other browser →
share another `main.py` (becomes `main (2).py`) → switch via viewer tabs →
copy/download → host ends party.

## Netlify-তে ডিপ্লয় / Deploy to Netlify

**Option A — Git (recommended):**
1. Push this folder to a GitHub repo.
2. Netlify → Add new site → Import an existing project → pick the repo.
3. **Base directory:** the folder containing `netlify.toml` (repo root if this folder
   *is* the repo root; otherwise set it to this folder's path, e.g. `partyshare-core`).
   **Build command: leave blank.** Publish directory `public` and functions directory
   `netlify/functions` are read from `netlify.toml`.
4. Deploy. The function declares `config.path = '/api/*'`, so `/api/*` is served
   directly — do **not** add a `[[redirects]]` block for `/api/*` (it conflicts).
5. **Smoke test:** open the site → create a party → join from a second phone/browser
   with the code → share text, an image and a small file → download it back →
   share a code file (`</> কোড`, e.g. `main.py`) → comment on it from the second
   browser → download the code file (must arrive as a plain-text attachment).

**Option B — Netlify CLI:**
```bash
cd partyshare-core
npx netlify login
npx netlify init        # or: npx netlify link   (connect this folder to a site)
npx netlify deploy --prod
```
Then run the same smoke test as above.

**Option C — Drag & drop: static preview only — the API will NOT work.**
Dragging the folder into the Netlify dashboard deploys the static frontend, but the
`/api/*` function is not reliably included, so create/join/share will fail.
Use Option A or B for a working site.

## Vercel-এ ডিপ্লয় / Deploy to Vercel

1. Push this folder to a GitHub repo, then Vercel → Add New → Project → import the repo.
   (Or run `npx vercel --prod` in this folder.)
2. **Root directory:** the folder containing `vercel.json` (set it if the repo root is a
   parent folder). Framework preset: **Other**. **Build command: leave blank.**
   `vercel.json` serves `public/` and rewrites `/api/*` to `api/index.mjs`.
3. Deploy, then **smoke test**: create a party → join from a second phone → share
   text/image/file → download → share a code file (`</> কোড`) → comment on it from
   the second phone → download the code file (plain-text attachment).
   Note the 3 MB file limit on Vercel (see table above).

## ⚠️ সৎ সীমাবদ্ধতা / Honest storage limits (read this)

- **Netlify/Vercel (serverless): ডেটা মেমোরিতে থাকে** (`lib/store-memory.mjs`)।
  ফাংশনের ইনস্ট্যান্স রিস্টার্ট হলে বা অন্য ইনস্ট্যান্সে রিকোয়েস্ট গেলে পার্টি হারিয়ে যেতে পারে।
  এটি **ডেমো / ছোট সেশনের** জন্য ঠিক আছে, প্রোডাকশনের জন্য নয়।
- **Serverless memory does not persist** across instances or restarts. Demo / short sessions only.
- **লোকাল `node server.js`**: ডিস্কে পারসিস্ট করে, রিস্টার্টে টিকে থাকে (টেস্টে যাচাই করা)।
- **প্রোডাকশনের জন্য** Firebase (Firestore + Storage) বা Supabase অ্যাডাপ্টার লাগবে।
  কোডে সেই জায়গা তৈরি: `lib/core.mjs` শুধু এই store interface ব্যবহার করে —

  ```js
  getParty(code), saveParty(party), deleteParty(code),
  putFile(fileId, buffer), getFile(fileId), deleteFile(fileId)  // all async
  ```

  নতুন `lib/store-firebase.mjs` (বা Supabase) লিখে Netlify/Vercel অ্যাডাপ্টারে
  `createMemoryStore()`-এর জায়গায় সেটি বসালেই হবে; ফ্রন্টএন্ড ও core বদলাতে হবে না।
  (Firestore অ্যাডাপ্টার এখন চালু আছে — নিচের Database অংশ দেখুন।)
- নিরাপত্তা: `.exe .sh .bat .msi .dll .com .scr .svg .ps1 .html .htm .js .jar .apk`
  ফাইল ব্লক করা। ফাইলের Content-Type এক্সটেনশন allowlist থেকে নির্ধারিত হয় (ক্লায়েন্টের
  MIME বিশ্বাস করা হয় না; CRLF/ভুল MIME → 400, ভুল base64 → 400)। ডাউনলোডে
  `X-Content-Type-Options: nosniff` + `Content-Security-Policy: sandbox` থাকে;
  ছবির প্রিভিউ শুধু png/jpg/gif/webp-এর জন্য inline হয়।
- লাইভ আপডেট polling দিয়ে (প্রতি ~২ সেকেন্ডে state চেক; এটাই সদস্যের heartbeat) —
  serverless-এও কাজ করে। কোডের মূল লেখা state-এ যায় না (শুধু মেটাডেটা+কমেন্ট),
  ভিউয়ার খুললে আলাদা করে আনা হয় — তাই polling হালকা থাকে।
- কোড ফাইল সবসময় plain text: ভিউয়ারে `textContent` দিয়ে দেখানো হয় (XSS-safe,
  syntax highlighting নেই), ডাউনলোড সবসময় `text/plain` attachment। `.html/.js/.sh`
  কোড হিসেবে শেয়ার করা যায়, কিন্তু কখনো রেন্ডার/রান হয় না।
- হোস্টের ইমেইল শুধু সার্ভারে থাকে, অন্য সদস্যদের দেখানো হয় না। প্রত্যেক সদস্যের আলাদা গোপন token।

## গঠন / Structure

```
public/                 static frontend (separate files, no CDN)
  index.html            home: create / join, stat cards, CV ATS Checker, 31 Coming Soon tools
  party.html            WhatsApp-like session: members | chat bubbles+composer | files/code tabs
                        (+ code dialog, code viewer with line numbers, comment/debug thread)
  css/style.css
  js/api.js  js/ui.js  js/home.js  js/party.js  js/ats.js  js/tools.js
lib/
  core.mjs              shared logic + limits/TTL/quotas (config via createCore options)
  store-memory.mjs      serverless adapter (demo only, see limits above)
  store-disk.mjs        local adapter: data/db.json + data/uploads/
netlify/functions/api.mjs   Netlify Functions v2 (config.path = /api/*, 3 MB limit)
api/index.mjs               Vercel serverless function (3 MB limit)
server.js                   local dev server, zero deps, http://localhost:3000 (10 MB)
test-agents.js              multi-agent end-to-end + regression test
netlify.toml  vercel.json  .env.example  .gitignore
```

## API

| Method | Path | Who | Notes |
|---|---|---|---|
| GET | `/api/config` | anyone | real platform limits (drives UI labels) |
| POST | `/api/party/create` | host | `{name, email}` → `{code, token, party, config}`; 10/hour/IP |
| POST | `/api/party/join` | guest | `{code, name}` (Bangla digits ok) → token; 51st = 403 Bengali; failed joins rate-limited, correct code still joins |
| GET | `/api/party/state?code=` | member (`x-token` header) | members + shares + code-file metadata/comments (no code body) + `expiresAt` (poll ~2s = heartbeat) |
| POST | `/api/party/message` | member | `{code, text}`; 1000-share cap; text bytes count toward 500 MB quota |
| POST | `/api/party/upload` | member | `{code, filename, mime, dataBase64, folderId?}`; per-file + aggregate quota, blocked extensions / bad MIME / bad base64 → 400 |
| GET | `/api/party/download?code=&shareId=[&inline=1]` | member | file bytes, nosniff + CSP sandbox; Bangla filename via RFC 5987 |
| POST | `/api/party/code` | member | `{code, filename, language?, content, folderId?}` (`language:"auto"`/omitted = detect from extension); empty → 400, >200 KB → 413, binary ext (.exe/.dll/…) → 400, filename sanitized to basename; duplicate names get `name (2).ext` display name, never overwrite; also adds a `type:"code"` chat card |
| GET | `/api/party/code/list?code=[&folderId=all\|unfiled\|<id>]` | member | code-file metadata + comments (no code body), optional folder filter |
| GET | `/api/party/code/get?code=&codeId=` | member | one code file incl. `content` + comments |
| GET | `/api/party/code/download?code=&codeId=` | member | always `text/plain` attachment + nosniff + CSP sandbox (.html/.js code is never rendered/executed) |
| POST | `/api/party/code/comment` | member | `{code, codeId, text}` (≤2000 chars, 200/file); replicates via state polling |
| GET | `/api/party/code/comments?code=&codeId=` | member | comment thread for one code file |
| POST | `/api/party/leave` | guest | frees the seat |
| POST | `/api/party/end` | host only | deletes party + files |
| POST | `/api/party/folder` | member | `{code, name}` → folder (unique name, max 100) |
| GET | `/api/party/folder/list?code=` | member | folders with file/code counts |
| POST | `/api/party/folder/rename` / `/delete` | host or creator | delete keeps contents as unfiled |
| POST | `/api/party/move` | member | `{code, kind: code\|file, itemId, folderId\|null}` |
| — | expired party (48 h) | — | 404 with Bengali expiry message; party + files cleaned up |

## অ্যাডমিন প্যানেল / Admin panel (কে কে কানেক্ট করেছে)

মালিকের জন্য আলাদা পেজ: **`/admin.html`** — কোন পার্টি চলছে, কে হোস্ট,
কারা জয়েন করেছে, কে এখন অনলাইন, সাম্প্রতিক শেয়ার/কার্যকলাপ — সব দেখা যায়।

1. সার্ভারে `ADMIN_PASSWORD` env var সেট করুন (নিজের বেছে নেওয়া শক্ত
   পাসওয়ার্ড)। এটা শুধু সার্ভারে থাকে — কোডে, GitHub রিপোতে বা
   ফ্রন্টএন্ডে কখনো লিখবেন না, কাউকে শেয়ারও করবেন না।
   - **Vercel:** Project → Settings → Environment Variables →
     `ADMIN_PASSWORD` যোগ করুন → Redeploy।
   - **Netlify:** Site settings → Environment variables → একইভাবে।
   - **লোকাল:** `ADMIN_PASSWORD=... node server.js`
2. ব্রাউজারে `https://আপনার-ডোমেইন/admin.html` খুলুন, পাসওয়ার্ড দিন।
   পাসওয়ার্ড কোথাও সেভ হয় না (পেজ বন্ধ করলেই মুছে যায়)।
3. "রিফ্রেশ" চাপলেই সর্বশেষ অবস্থা আসবে। বন্ধুদের শুধু মূল লিংকটা
   (`/`) শেয়ার করুন — অ্যাডমিন পাসওয়ার্ড শুধু আপনার কাছে থাকবে।

`ADMIN_PASSWORD` সেট না থাকলে প্যানেল বন্ধ থাকে (503)। ভুল পাসওয়ার্ডে
401, বারবার ভুল দিলে rate-limit (429)। API: `GET /api/admin/overview`
(`x-admin-password` header)।

## ডাটাবেস / Database (production) — Firebase Firestore

Firestore adapter তৈরি (`lib/store-firestore.mjs`, zero dependency —
শুধু Node built-ins + fetch)। তিনটা env var সেট থাকলেই Netlify/Vercel/
লোকাল সব জায়গায় Firestore ব্যবহার হবে; না থাকলে আগের মতোই
serverless-এ in-memory (demo), লোকালে disk। কোন store চলছে তা সার্ভার
log-এ শুধু নামে দেখায় (`store: firestore/memory/disk`), মান কখনো নয়।

কেন Firestore (MongoDB Atlas-এর বদলে): ফ্রি Spark প্ল্যানে 1 GiB
storage, দিনে 50k reads / 20k writes, 50k monthly active users —
Atlas M0-র 512 MB-এর চেয়ে বেশি।

### Firebase সেটআপ (একবার, নিজের Google account দিয়ে)

1. [console.firebase.google.com](https://console.firebase.google.com) →
   **Add project** → নাম দিন (Analytics বন্ধ রাখলেও চলবে)।
2. বাম মেনু **Build → Firestore Database → Create database** →
   **Production mode** → region বেছে নিন (কাছেরটা, যেমন `asia-south1`)।
   Production mode-এ client সরাসরি কিছু পড়তে/লিখতে পারে না — এই অ্যাপ
   শুধু সার্ভার (service account) দিয়ে access করে, তাই rules বদলানোর
   দরকার নেই।
3. **Project settings (gear) → Service accounts → Generate new private
   key** → JSON ফাইল ডাউনলোড হবে। এই ফাইল কারো সাথে শেয়ার করবেন না,
   রিপোতে রাখবেন না।
4. JSON থেকে তিনটা মান Vercel-এ বসান: Project → Settings →
   **Environment Variables** →
   - `FIREBASE_PROJECT_ID` ← JSON-এর `project_id`
   - `FIREBASE_CLIENT_EMAIL` ← JSON-এর `client_email`
   - `FIREBASE_PRIVATE_KEY` ← JSON-এর `private_key` (পুরোটা, `\n`
     সহ যেমন আছে তেমনই বসালেও চলবে — কোড নিজে ঠিক করে নেয়)
   - সাথে `ADMIN_PASSWORD`-ও (অ্যাডমিন প্যানেলের জন্য)
5. **Redeploy** করুন। Log-এ `store: firestore` দেখলে কানেক্ট হয়েছে।
   দুই ফোনে একই কোডে জয়েন করে smoke test করুন।

### সীমা (সৎ হিসাব)

- Firestore document সর্বোচ্চ 1 MiB: একটা পার্টির পুরো state এক
  document-এ থাকে, ~900 KB পেরোলে বাংলা error আসবে ("নতুন পার্টি
  খুলুন")। আপলোড করা ফাইল আলাদা chunk document-এ ভাগ হয়ে থাকে,
  তাই 3 MB ফাইলও ঠিকঠাক যায়।
- ফ্রি কোটা: দিনে 50k reads / 20k writes। Polling (২ সেকেন্ড) সহ
  ভারী ব্যবহারে writes আগে শেষ হতে পারে — তখন Blaze (pay-as-you-go)
  লাগবে, অথবা polling কমাতে হবে।
- পার্টি 48 ঘণ্টায় expire হয়; মেয়াদ শেষের document পরের access-এ
  মুছে যায়। কোড ফাইলের content এখন party document-এ নয়, ফাইলের মতোই
  আলাদা chunk document-এ থাকে (`code-<id>`) — তাই ৫০টা practice code-এও
  party document ছোট থাকে। পুরনো পার্টির inline code content-ও পড়া যায়।

## GitHub + Vercel deploy চেকলিস্ট

1. `.gitignore`-এ `.env`, `.env.local`, `node_modules`, `data/`,
   `uploads/`, `.vercel/` আছে — কোনো secret রিপোতে যাবে না।
2. GitHub-এ নতুন repo বানিয়ে `main` ব্রাঞ্চ push করুন।
3. Vercel: Add New → Project → repo import → Framework "Other",
   Output Directory `public` (vercel.json থেকেই আসে)।
4. Environment Variables-এ `ADMIN_PASSWORD` + তিনটা `FIREBASE_*`
   সেট করুন (উপরের Firebase সেটআপ দেখুন)।
5. Deploy → লাইভ লিংক বন্ধুদের শেয়ার করুন; নিজে `/admin.html`-এ
   ঢুকে দেখুন কে কে কানেক্ট করছে।
6. Smoke test: দুই ফোনে একই কোডে জয়েন করে টেক্সট/কোড শেয়ার যাচাই করুন।
