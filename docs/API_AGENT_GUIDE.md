# API & CLI Guide for Agentic AI

Use this guide when operating **Automation Post** programmatically from OpenCode, Antigravity, Codex, Claude, or local automation scripts.

## Base URL & Discovery

- Local server only: `http://127.0.0.1:3000` (binds strictly to localhost).
- Start server (low-RAM, zero Electron): `node src/web/server.js` or `Launch-AutomationPost.vbs`.
- Stop server cleanly: `Stop-AutomationPost.vbs` or `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/launch.ps1 -Stop`.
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

- `node scripts/threads.js --dry-run --limit=1` / `pnpm run threads:login`
- `node scripts/instagram.js --dry-run --limit=1` / `pnpm run instagram:login`
- `node scripts/x.js --dry-run --limit=1` / `pnpm run x:login`
- `pnpm run verify:fast` (lint + client lint + typecheck)
- `pnpm run check` (full CI parity)
