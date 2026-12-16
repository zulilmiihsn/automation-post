# API & CLI Guide for Agentic AI

Use this guide when operating **LarisPosting** from a terminal AI Agent (Claude Code, Codex, OpenCode, Antigravity, Gemini CLI) or local automation scripts.

## Per-Channel Agent Playbooks (Baca Sesuai Kanal Target)

Setiap media sosial punya aturan panjang teks, syarat foto, mekanisme jadwal, dan kode error sendiri. Baca panduan spesifik sebelum menjalankan aksi:

- **Facebook** (Marketplace, Viral Share, Sundul, Komentar, Messenger): [docs/channels/FACEBOOK.md](channels/FACEBOOK.md) — `node scripts/agent-cli.js help facebook`
- **Threads** (Post <= 500 char, Jadwal, Search Async, Komentar, DM Inbox/Requests): [docs/channels/THREADS.md](channels/THREADS.md) — `node scripts/agent-cli.js help threads`
- **Instagram** (Feed wajib foto lokal, <= 2200 char, Jadwal, Insights, DM): [docs/channels/INSTAGRAM.md](channels/INSTAGRAM.md) — `node scripts/agent-cli.js help instagram`
- **X / Twitter** (Tweet <= 280 char, Native Chrome, Buyer Search, Reply, DM): [docs/channels/X.md](channels/X.md) — `node scripts/agent-cli.js help x`

## Recommended Entry Point: `scripts/agent-cli.js`

Prefer the built-in zero-dependency modular CLI (`scripts/agent-cli.js` + `scripts/cli/*.js`) over hand-writing `curl` / `Invoke-RestMethod` calls. It enforces localhost-only access, checks `/api/automation-status` before launching Playwright browsers, handles base64url Facebook thread keys automatically, validates external affiliate URLs against SSRF, and outputs clean JSON.

```powershell
# Help ringkas atau per topik (hemat token)
node scripts/agent-cli.js help
node scripts/agent-cli.js help <facebook|threads|instagram|x|affiliate|posts|inbox>

# Check server + queue + accounts + action budget + logs + reports
node scripts/agent-cli.js status
node scripts/agent-cli.js accounts
node scripts/agent-cli.js accounts toggle threads <accountId> --active=true
node scripts/agent-cli.js stores
node scripts/agent-cli.js budget
node scripts/agent-cli.js logs --limit=30
node scripts/agent-cli.js reports list

# Upload image -> returns { imagePath: "/assets/..." }
node scripts/agent-cli.js upload "C:\path\image.jpg"

# Jualan (Produk)
node scripts/agent-cli.js products list --store=1
node scripts/agent-cli.js products create --title="Judul" --price=1500000 --store=1

# Bank Post (space=growth)
node scripts/agent-cli.js presets list
node scripts/agent-cli.js posts list
node scripts/agent-cli.js posts create --json-file=post.json
node scripts/agent-cli.js posts publish <targetId>

# Affiliate (space=affiliate)
node scripts/agent-cli.js affiliate list
node scripts/agent-cli.js affiliate create --name="Produk" --url="https://..." --program=shopee --commission="10%" --score=85
node scripts/agent-cli.js affiliate draft <itemId> --playbook=post --channel=threads
node scripts/agent-cli.js affiliate queue

# Affiliate Agentic — agent mencari tahu & memilih sendiri, user cukup beri link
node scripts/agent-cli.js affiliate research "https://s.shopee.co.id/..." --create
node scripts/agent-cli.js affiliate today --limit=3 --channel=threads --queue --account=<accountId>
node scripts/agent-cli.js affiliate hunt <itemId> --channel=threads --account=<accountId> --playbook=comment --limit=3

# Riset, Reply, Jadwal, & Inbox (facebook | threads | instagram | x)
node scripts/agent-cli.js threads search --account=<id> --query="cari motor berau"
node scripts/agent-cli.js threads search-get <searchId>
node scripts/agent-cli.js x search --account=<id> --query="cari motor berau" --limit=15
node scripts/agent-cli.js x reply-draft --text="cari motor matic" --author="user"
node scripts/agent-cli.js ig analytics --account=<id>
node scripts/agent-cli.js inbox threads --account=<id>
node scripts/agent-cli.js messages threads "<threadKey>"
node scripts/agent-cli.js sync-inbox threads --account=<id>
node scripts/agent-cli.js send-dm threads --account=<id> --thread="https://..." --text="Halo..."
node scripts/agent-cli.js followup-dm threads --account=<id>
```

Sample `post.json` for `posts create --json-file=post.json`:
```json
{
  "space": "growth",
  "title": "Tips Cek Motor Bekas",
  "text": "3 hal wajib dicek sebelum beli motor bekas di Berau...",
  "imagePath": "/assets/uuid.jpg",
  "targets": [
    { "channel": "threads", "accountId": "acc-id", "scheduledAt": "2026-12-16 09:00:00" }
  ]
}
```

## Base URL & Discovery

- Local server only: `http://127.0.0.1:3000` (binds strictly to localhost).
- Start server (low-RAM, zero Electron): `node src/web/server.js` or `Launch-LarisPosting.vbs`.
- Stop server cleanly: `Stop-LarisPosting.vbs` or `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch.ps1 -Stop`.
- Machine-readable manifest: `GET http://127.0.0.1:3000/api/agent-manifest`.

## Mandatory Operating Rules (Zero Fail-Open Fallback)

1. **Check queue lock first**: Always call `GET /api/automation-status` before triggering any Playwright action. If `isAnyRunning === true`, wait or stop — never launch parallel browsers (6GB RAM limit + profile lock).
2. **No fail-open fallbacks**: If a selector, header username, direction verification, scroll settlement, or hash check fails (`409` / coded error), **stop and report**. Never guess recipient IDs, click unverified buttons, or retry after a submit was triggered.
3. **Never bypass login/CAPTCHA/PIN**: Login endpoints open a headful browser for manual human login only.
4. **Never mutate SQLite directly for live sends**: Always go through HTTP endpoints or official CLI scripts so atomic reservations (`claim*`, `reserve*`) and cooldowns run.

## Standard HTTP Status Semantics

- `200`: Completed (check `deliveryVerified`, `uncertain`, or partial `errors[]` on multi-account sync).
- `400`: Invalid input, missing field, or unlinked account.
- `404`: Resource / account / schedule not found.
- `409`: Safe fail-closed refusal — queue busy, hash mismatch, recipient/direction unverified, or duplicate attempt blocked. **Do not blind-retry.**
- `502`: Upstream Playwright/AI/session failure.

## Key API Endpoints

### System & Catalog
- `GET /api/health` — Server liveness & monitor status.
- `GET /api/automation-status` — Live queue flags (`isAnyRunning`, `runningModes`, per-channel booleans).
- `GET /api/agent-manifest` — Self-describing JSON capability & endpoint manifest.
- `GET /api/listings` / `POST /api/listings` — Product catalog (Jualan).
- `POST /api/upload` — Multipart image upload (`photos`, max 10 files, 10MB each, magic-byte verified).

### Account Presets, Bank Konten (Growth) & Affiliate Vault
- `GET /api/account-presets` / `POST /api/account-presets` (`{ name, targets: [{ channel, accountId }] }`) / `DELETE /api/account-presets/:id`
- `GET /api/content-bank?space=growth` (strict: `space` must be `growth` or `affiliate`, never `all`)
- `POST /api/content-bank` (`{ space, title, text, imagePath, affiliateItemId, pillar, targets: [{ channel, accountId, scheduledAt }] }`)
- `PUT /api/content-bank/:id` / `DELETE /api/content-bank/:id`
- `POST /api/content-bank/targets/:targetId/publish` / `POST /api/content-bank/targets/:targetId/cancel`
- `GET /api/affiliate/items` / `POST /api/affiliate/items` / `PUT /api/affiliate/items/:id` / `DELETE /api/affiliate/items/:id`
- `POST /api/affiliate/draft` (`{ affiliateItemId, playbook: "post"|"comment"|"quote"|"dm", channel, contextText }`)

#### Affiliate Agentic Loop (terminal agent, bukan UI)

User cukup memberi link affiliate. Agent yang bekerja penuh dari terminal:

1. **Intake — `affiliate research <url> [--create]`**: CLI memvalidasi URL HTTPS publik (anti-SSRF di setiap hop redirect, maks 5 hop), mengambil metadata produk (OG tags, JSON-LD Product), lalu mengusulkan nama produk, program/marketplace, kata kunci, dan poin jual. **URL affiliate asli user tetap dipertahankan** (`resolvedUrl` disimpan terpisah untuk transparansi) agar tracking komisi shortlink tidak hilang.
2. **Rekomendasi harian — `affiliate today [--limit=N] [--channel=...] [--playbook=...] [--queue --account=<id>]`**: CLI menghitung skor transparan per item (prioritas manual + bonus komisi %, foto, poin jual, kata kunci, kesegaran, penalti bila sudah diantrekan hari ini berdasarkan WITA/+08:00), memilih yang terbaik dengan keragaman program, lalu membuat draft AI per item. `--queue` wajib menyertakan `--account=<id>` untuk channel auto-publish (dan otomatis tanpa target auto-publish jika channel tidak didukung seperti Facebook atau Instagram tanpa foto lokal).
3. **Hunt target — `affiliate hunt <itemId> --account=<id> [--channel=threads|x] [--playbook=comment|quote] [--queue]`**: CLI mencari postingan publik berdasarkan kata kunci item (polling exact `searchId` untuk Threads, unwrap `results` untuk X), memberi skor niat beli, membuang postingan akun sendiri (lookup username penuh), lalu membuat draft komentar/quote per kandidat. `--queue` menyimpan draft **tanpa target auto-publish feed** (dengan catatan `[Target: <url>]`) agar komentar tidak pernah terposting sebagai post feed mandiri.

Approval gate tetap berlaku: agent menyajikan rencana (link terpilih, alasan skor, target, draft) dan hanya mengeksekusi antrean/publish setelah user menyetujui, kecuali user secara eksplisit memerintahkan mode auto-queue (--queue) untuk run tersebut.

### Facebook
- `GET /api/accounts` / `POST /api/accounts` / `POST /api/accounts/:id/link`
- `POST /api/run-automation` (`{ mode: "all"|"marketplace"|"viral"|"comment"|"chat", accountId }`)
- `POST /api/stop-automation` (`{ mode }`)
- `POST /api/run-sundul` (`{ autoMode, ids, accountId }`)
- `GET /api/chat/threads` / `POST /api/chat/sync` / `POST /api/chat/send` / `POST /api/chat/followup`

### Threads
- `GET /api/threads/accounts` / `POST /api/threads/accounts` / `POST /api/threads/accounts/:id/login`
- `GET /api/threads/preview?listingId=<id>`
- `POST /api/threads/run` (`{ accountId, listingIds, limit, topic, headless, force }`)
- `GET /api/threads/schedules?accountId=<id>` / `POST /api/threads/schedules` / `POST /api/threads/schedules/:id/cancel`
- `POST /api/threads/searches` / `GET /api/threads/interactions`
- `GET /api/threads/dm/threads?accountId=<id>` / `GET /api/threads/dm/threads/:key/messages`
- `POST /api/threads/dm/sync` (`{ accountId? }`)
- `POST /api/threads/dm/send` (`{ accountId, threadUrl | username, text }`)
- `POST /api/threads/dm/followup` (`{ accountId? }`)

### Instagram (Requires Photo for Feed)
- `GET /api/instagram/accounts` / `POST /api/instagram/accounts` / `POST /api/instagram/login`
- `GET /api/instagram/preview?listingId=<id>`
- `POST /api/instagram/run` (`{ accountId, listingIds, limit, headless, force }`)
- `GET /api/instagram/schedules?accountId=<id>` / `POST /api/instagram/schedules`
- `GET /api/instagram/threads` / `POST /api/instagram/threads/sync` / `POST /api/instagram/send` / `POST /api/instagram/followup`

### X / Twitter (`<= 280` chars, Text-Only or Photo)
- `GET /api/x/accounts` / `POST /api/x/accounts` / `POST /api/x/login` (`{ accountId }`)
- `GET /api/x/preview?listingId=<id>`
- `POST /api/x/run` (`{ accountId, listingIds, limit, headless, force }`)
- `GET /api/x/schedules?accountId=<id>` / `POST /api/x/schedules` / `POST /api/x/schedules/:id/cancel`
- `POST /api/x/search` (`{ accountId, query, limit }`) / `GET /api/x/searches` / `GET /api/x/searches/:id/results`
- `POST /api/x/replies/draft` (`{ buyerMessage, author, query }`) / `POST /api/x/replies` (`{ accountId, postUrl, text }`)
- `GET /api/x/dm/threads?accountId=<id>` / `GET /api/x/dm/threads/:key/messages`
- `POST /api/x/dm/sync` (`{ accountId? }`) / `POST /api/x/dm/send` (`{ accountId, threadUrl, text }`) / `POST /api/x/dm/followup` (`{ accountId? }`)

## CLI Commands (Direct Script Access)

- `node scripts/threads.js --dry-run --limit=1` / `pnpm run threads:login -- --account-id=<id>`
- `node scripts/instagram.js --dry-run --limit=1` / `pnpm run instagram:login -- --account-id=<id>`
- `node scripts/x.js --dry-run --limit=1` / `pnpm run x:login -- --account-id=<id>`
- `pnpm run verify:fast` (lint + client lint + typecheck)
- `pnpm run check` (full CI parity)
