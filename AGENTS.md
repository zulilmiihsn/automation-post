# AGENTS.md — LarisPosting

Local-first 4-channel social commerce & growth workstation built with **Playwright Stealth**, **Node.js + Express 5**, **SQLite (`better-sqlite3`, WAL mode)**, **React 19 + Vite 8**, and an optional **Cloudflare Worker** (`workers/threads-publisher`) for official Threads API publishing.

Channels: **Facebook** (Marketplace, Share Grup, Comment, Sundul, Messenger Chat), **Threads** (Browser + Worker), **Instagram** (Browser Feed, DM, Public Insights), and **X** (Browser Post, Search, Reply, DM).

## Operating as a Terminal AI Agent (Primary Workflow)

The web dashboard (`http://127.0.0.1:3000`) is kept clean for visual management. **AI Agentic tasks (research, drafting, finding buyers/affiliate links, queuing posts, replying to DMs) are executed by YOU from the terminal** using the built-in CLI toolkit:

```powershell
# 1. Always check server, browser queue lock, and linked accounts first
node scripts/agent-cli.js status
node scripts/agent-cli.js help

# If server is offline, start it first:
# node --max-old-space-size=256 src/web/server.js

# 2. Mode Jualan (Toko, Produk, Posting Sosmed)
node scripts/agent-cli.js stores
node scripts/agent-cli.js products list --store=1
node scripts/agent-cli.js products create --title="Honda Beat 2022" --price=14500000 --store=1
node scripts/agent-cli.js threads preview 12
node scripts/agent-cli.js threads post --account=<id> --listing=12 --topic=Berau
node scripts/agent-cli.js x preview 12
node scripts/agent-cli.js ig preview 12
node scripts/agent-cli.js fb run marketplace --account=<id>

# 3. Mode Bank Post (Konten Kembangkan Akun, space=growth)
node scripts/agent-cli.js upload "C:\path\foto.jpg"
node scripts/agent-cli.js presets list
node scripts/agent-cli.js posts list
node scripts/agent-cli.js posts create --json-file=draft.json
node scripts/agent-cli.js posts publish <targetId>

# 4. Mode Affiliate (Link Vault, Scoring, Draft, Antrean)
node scripts/agent-cli.js affiliate list
node scripts/agent-cli.js affiliate create --name="Helm Retro" --url="https://..." --program=shopee --commission="12%" --score=88
node scripts/agent-cli.js affiliate draft <itemId> --playbook=post --channel=threads
node scripts/agent-cli.js affiliate queue

# 4b. Affiliate Agentic (agent yang cari tahu & memilih sendiri; user cukup beri link)
node scripts/agent-cli.js affiliate research "https://s.shopee.co.id/..." --create   # link -> nama produk, program, kata kunci, poin jual otomatis
node scripts/agent-cli.js affiliate today --limit=3 --channel=threads --queue --account=<id> # rekomendasi link terbaik hari ini + draft AI (+ antrean bila --queue)
node scripts/agent-cli.js affiliate hunt <itemId> --channel=threads --account=<id> --playbook=comment # cari postingan target, skor niat beli, buatkan komentar/quote
# Urutan kerja agent: research -> today -> hunt -> review draft dari output JSON -> queue untuk approval user. Jangan publish/komentar massal tanpa persetujuan eksplisit.

# 5. Riset / Cari Pembeli & Inbox DM (4 Kanal)
node scripts/agent-cli.js threads search --account=<id> --query="cari motor berau"
node scripts/agent-cli.js threads searches --account=<id>
node scripts/agent-cli.js x search --account=<id> --query="cari motor berau" --limit=15
node scripts/agent-cli.js x results <searchId>
node scripts/agent-cli.js inbox threads --account=<id>
node scripts/agent-cli.js messages threads "<threadKey>"
node scripts/agent-cli.js sync-inbox threads --account=<id>
node scripts/agent-cli.js send-dm threads --account=<id> --thread="https://..." --text="Halo kak..."
```

> **Windows PowerShell tip**: For complex payloads with quotes or newlines, save JSON to a temp file and pass `--json-file=<path>` instead of inline `--json='...'`. Always confirm with the user before triggering live external posts, replies, or DMs unless explicitly instructed to send live. Full endpoint reference: `docs/API_AGENT_GUIDE.md` or `node scripts/agent-cli.js manifest`.

## Runtime & Windows PowerShell 5.1 Rules

- **Server & native SQLite**: Run `node` (`node src/web/server.js` or `pnpm start`). `better-sqlite3` is a native Node addon.
- **Scripts & package manager**: Use `pnpm` (`packageManager: pnpm@11.1.3`) or `bun` where compatible; verify CI parity with `pnpm`.
- **Windows PowerShell 5.1**: Do NOT use `&&` or `||`. Chain with `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`.
- **Localhost binding**: Server refuses non-localhost `HOST` (`127.0.0.1`, `localhost`, `::1`). Only `GET /api/catalog` is exempt for public storefront read access.
- **One-Click Windows launcher (low-RAM, no Electron)**: `Launch-LarisPosting.vbs` starts Node hidden + opens Chrome `--app=http://127.0.0.1:3000` (PowerShell exits immediately, 0 MB tray overhead). `Stop-LarisPosting.vbs` shuts down cleanly. Optional tray: `scripts/launch.ps1 -Tray`.

## Hard Safety Invariants (Never Violate)

1. **Fail-closed (ZERO fail-open fallbacks)**: Never add permissive fallbacks that guess target IDs, click unverified buttons, assume unknown sender direction, or fabricate empty baselines. Stop cleanly with a coded error / `409`.
2. **Reserve-before-submit**: Atomically claim/reserve the SQLite row and action budget before clicking Post or pressing Enter.
3. **Zero retry after submit**: A `submitted` or `unverified` outcome stops the batch and is never retried automatically. Manual reconciliation only (`scripts/resolve-chat-attempt.js`, `scripts/resolve-viral-master.js`).
4. **Never bypass gates**: Never auto-solve CAPTCHA, 2FA, login screens, or Messenger PIN recovery. Login is always manual + headful.
5. **Low-resource & global single-browser lock**: Stay lightweight (no Electron wrapper; Playwright browsers launch on demand and close in `finally`). All browser jobs go through `src/web/services/queueService.js` (`JobQueue` + `externalBusy`) — one browser at a time to stay within 6GB RAM.
6. **Atomic SQLite claims & boot reconciliation**: `src/web/server.js` reconciles orphaned queues, hanging `posting` listings, and interrupted searches/runs on startup. Preserve atomic transactions.
7. **Secrets & live state stay untracked**: Never commit `data/`, `*.db`, `profiles/`, `assets/`, or `.env`.

## Quick File-Lookup Map

| Need to change... | Open file(s) |
| --- | --- |
| Express app, security headers, localhost guard | `src/web/app.js`, `src/web/server.js` |
| REST API routes & upload validation | `src/web/routes/api.js` |
| Global browser queue & child process spawn | `src/web/services/queueService.js` |
| SQLite schema, migrations, data access | `src/web/services/databaseSchema.js`, `src/web/services/dataMigrations.js`, `src/web/services/dataService.js` |
| Storage & isolated profile directories | `src/web/services/storagePaths.js` |
| Facebook orchestrator (Marketplace/Viral/Comment/Chat) | `src/core/orchestrator.js`, `src/core/orchestrator/*.js` |
| Facebook Marketplace / Feed / Share / Sundul / Chat | `src/services/marketplace/*.js`, `src/services/feedService.js`, `src/services/shareService.js`, `src/services/chatService.js`, `scripts/sundul.js` |
| Threads browser publish, search, replies, DM, scheduler | `scripts/threads.js`, `src/services/threadsBrowser.js`, `src/services/threadsDm.js`, `src/services/threadsScheduler.js`, `src/web/controllers/ThreadsController.js` |
| Threads Cloudflare Worker (official API) | `workers/threads-publisher/src/index.js`, `scripts/push-threads.js` |
| Instagram browser publish, DM, insights, scheduler | `scripts/instagram.js`, `src/services/instagramBrowser.js`, `src/services/instagramDm.js`, `src/services/instagramScheduler.js`, `src/web/controllers/InstagramController.js` |
| X browser publish, search, reply, DM, scheduler | `scripts/x.js`, `src/services/xBrowser.js`, `src/services/x/*.js`, `src/services/xDm.js`, `src/services/xScheduler.js`, `src/web/controllers/XController.js` |
| AI provider (Groq / NVIDIA NIM) & prompts | `src/services/aiProvider.js`, `src/services/aiClient.js`, `src/services/aiPrompts.js` |
| React 19 dashboard shell & pages | `src/web/client/src/App.jsx`, `src/web/client/src/pages/*.jsx` |
| Terminal AI Agent CLI & modular subcommands | `scripts/agent-cli.js`, `scripts/cli/{core,system,inbox,channels,affiliate,help}.js` |
| Windows One-Click launcher & system tray | `scripts/launch.ps1`, `Launch-LarisPosting.vbs` |

## Verification Commands

Run from repo root before claiming work done:

- Fast static check (ESLint backend + client + TypeScript `checkJs`):
  `pnpm run verify:fast`
- Build React dashboard bundle:
  `pnpm run build:client`
- Full CI parity (Prettier + ESLint + client lint + typecheck + worker tests + full Jest suite):
  `pnpm run check`
- Targeted suites:
  `pnpm run test:viral` | `pnpm run test:worker` | `pnpm exec jest <test-file> --runInBand`

## Companion Docs

- Programmatic API & CLI guide for agents: `docs/API_AGENT_GUIDE.md` (live JSON: `GET /api/agent-manifest`)
- Per-channel AI Agent playbooks: `docs/channels/FACEBOOK.md`, `docs/channels/THREADS.md`, `docs/channels/INSTAGRAM.md`, `docs/channels/X.md`
- Channel capabilities & honesty matrix: `docs/CHANNEL_MATRIX.md`
- Locked revamp architecture & milestones: `docs/ROADMAP_REVAMP.md`
- Technical deep dives: `docs/threads-browser.md`, `docs/instagram-browser.md`, `docs/chat-offline-validation.md`
