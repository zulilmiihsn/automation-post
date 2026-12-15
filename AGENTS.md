# AGENTS.md — Automation Post

Local-first 4-channel social commerce & growth workstation built with **Playwright Stealth**, **Node.js + Express 5**, **SQLite (`better-sqlite3`, WAL mode)**, **React 19 + Vite 8**, and an optional **Cloudflare Worker** (`workers/threads-publisher`) for official Threads API publishing.

Channels: **Facebook** (Marketplace, Viral Share, Comment Attack, Sundul, Messenger Chat), **Threads** (Browser + Worker), **Instagram** (Browser Feed, DM, Public Insights), and **X** (Browser Post, Search/Prospek, Reply, DM).

## Runtime & Windows PowerShell 5.1 Rules

- **Server & native SQLite**: Run `node` (`node src/web/server.js` or `pnpm start`). `better-sqlite3` is a native Node addon.
- **Scripts & package manager**: Use `pnpm` (`packageManager: pnpm@11.1.3`) or `bun` where compatible; verify CI parity with `pnpm`.
- **Windows PowerShell 5.1**: Do NOT use `&&` or `||`. Chain with `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`.
- **Localhost binding**: Server refuses non-localhost `HOST` (`127.0.0.1`, `localhost`, `::1`). Only `GET /api/catalog` is exempt for public storefront read access.
- **One-Click Windows launcher (low-RAM, no Electron)**: `Launch-AutomationPost.vbs` starts Node hidden + opens Chrome `--app=http://127.0.0.1:3000` (PowerShell exits immediately, 0 MB tray overhead). `Stop-AutomationPost.vbs` shuts down cleanly. Optional tray: `scripts/launch.ps1 -Tray`.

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
| Windows One-Click launcher & system tray | `scripts/launch.ps1`, `Launch-AutomationPost.vbs` |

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
- Channel capabilities & honesty matrix: `docs/CHANNEL_MATRIX.md`
- Locked revamp architecture & milestones: `docs/ROADMAP_REVAMP.md`
- Channel specifics: `docs/threads-browser.md`, `docs/instagram-browser.md`, `docs/chat-offline-validation.md`
