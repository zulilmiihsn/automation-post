<div align="center">

# Facebook Marketplace, Groups & Threads Growth Automator

An autonomous social commerce & growth orchestration engine built with **Playwright Stealth**, **Groq / NVIDIA AI Agents**, **Express 5**, **SQLite**, **Cloudflare Workers**, and a **React 19 + Vite** operator dashboard.

[![React](https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black)](https://react.dev/)
[![Express](https://img.shields.io/badge/Express-5-000000?style=flat-square&logo=express&logoColor=white)](https://expressjs.com/)
[![Playwright](https://img.shields.io/badge/Playwright-Stealth-2EAD33?style=flat-square&logo=playwright&logoColor=white)](https://playwright.dev/)
[![SQLite](https://img.shields.io/badge/SQLite-Better--sqlite3-003B57?style=flat-square&logo=sqlite&logoColor=white)](https://www.sqlite.org/)
[![AI](https://img.shields.io/badge/AI-Groq_%2F_NVIDIA_NIM-F55036?style=flat-square&logo=fastapi&logoColor=white)](https://groq.com/)

[Overview](#overview) • [Capabilities](#core-capabilities) • [Tech Stack](#technology-stack) • [Code Quality](#code-quality)

</div>

---

## Overview

**Automation Post** is a fullstack automation platform designed to manage high-volume multi-account Facebook Marketplace listings, automated group broadcasting, auto-bumping (_sundul_), Messenger chat reply/follow-up, Threads and Instagram publishing/engagement, and AI-generated dynamic copywriting with anti-bot stealth protection and fail-closed safety guards.

## Quick start

```sh
cp .env.example .env  # then fill the values you need
pnpm install
pnpm exec playwright install chromium
pnpm start             # API at http://127.0.0.1:3000
```

Dashboard dev server: `pnpm --dir src/web/client dev` (port 3001).

Run all checks with `pnpm run check`. CI runs the same command on pushes to `main` and on pull requests.

---

## Core Capabilities

- **Playwright Stealth Engine**: Anti-detection browser automation using `playwright-extra`, `puppeteer-extra-plugin-stealth`, humanized interaction curves, and live selector-health telemetry (`/api/health/selectors`).
- **Multi-Provider AI Agent**: Contextual copywriting, listing classification, reply drafting, and agent planning via Groq API or NVIDIA NIM (`AI_PROVIDER=groq|nvidia`).
- **Modular Orchestrator**: Separated per-mode runners (`src/core/orchestrator/`) covering Marketplace, Viral Share, Comment Attack, and Chat polling with resumable checkpoints and circuit-breaker health monitoring.
- **Threads Publisher & Agent**: Local Threads browser automation plus a standalone Cloudflare Workers (`workers/threads-publisher`) publisher backed by D1, R2, and Cron.
- **Instagram Browser Channel**: Playwright-based posting, one-shot scheduling, DM reply/follow-up, and public insight capture for personal and business accounts (`docs/instagram-browser.md`).
- **Intelligent Sundul & Scheduler**: Configurable cron-based auto-bump engine with per-account daily budgets and quiet hours.
- **React 19 Operator Dashboard**: Live execution console, analytics charts, dynamic attribute editor, chat inbox, Threads manager, and media gallery.
- **Comprehensive Test & Quality Suite**: Jest + Supertest end-to-end coverage, ESLint, Prettier, and TypeScript `checkJs` static type-checking.

---

## Technology Stack

- **Automation Engine**: `Playwright`, `Playwright-Extra`, `Puppeteer Stealth Plugin`
- **AI Intelligence**: `Groq API`, `NVIDIA NIM API` (OpenAI-compatible)
- **Backend API**: `Node.js`, `Express 5`, `better-sqlite3` (WAL mode), `node-cron`, `multer`, `express-rate-limit`
- **Frontend Dashboard**: `React 19`, `Vite 8`, `CSS Modules`, `Recharts`, `Lucide Icons`
- **Threads Worker**: `Cloudflare Workers`, `D1`, `R2`, `Wrangler 4`
- **Quality & Typing**: `Jest 30`, `Supertest`, `ESLint 10`, `Prettier 3`, `TypeScript (checkJs)`

---

## Viral share safety

Viral share reserves each source/group pair before clicking Post and does not repeat an ambiguous
click. A group result of `submitted` means the Post click completed; it does **not** confirm that
Facebook accepted the post, that it is visible, or that a group admin approved it. The group
caption is pasted once without rechecking its content. Group identity is checked against the
actual click before a caption is entered or submitted.

Attempts recorded before group-identity checking was added may contain an incorrect group ID.
Do not reuse an affected master until its previous targets have been reconciled; duplicate
protection cannot be trusted for an incorrectly recorded target. In particular, the known
historical run for listing 270 requires reconciliation. The application does not automatically
block that master. Existing submitted or ambiguous attempts should not be blindly retried.

Run the focused local suite with `pnpm run test:viral`. It does not post to Facebook.

## Comment Attack safety

Use Comment Attack only on posts and comments you are authorized to interact with. A post URL
creates a top-level comment; a URL with `comment_id` targets that comment for a reply. Nested
reply targets containing `reply_comment_id` are not supported and are rejected.

Each attempt sends the listing description and one selected photo. Before the single Enter submit,
the application atomically reserves the normalized target/listing pair and consumes the account's
comment budget. A duplicate reservation or ambiguous result stops the run; it is not retried.
A `submitted` result means the Enter completed and the textbox cleared, not that Facebook
accepted or published the comment. Inspect an ambiguous attempt before taking further action.

Reservations only cover attempts recorded by the application and use normalized URLs; different
permalink forms for the same Facebook target may not share a key. Reconcile existing comments
and permalink aliases before running again. The application does not provide an automatic
resolution or retry for ambiguous comment attempts.

## Chat offline safety and limitations

See [offline validation](docs/chat-offline-validation.md) for evidence from saved Playwright logs,
local regression coverage, and remaining Facebook-specific limits. Inbox, follow-up and dashboard
sends share one guarded submit path: reserve before typing, recheck identity, then one Enter.
PIN recovery is manual-only; stored PINs are not entered automatically. Checkpoint/restriction/PIN
UI stops Chat rather than guessing or retrying. Automatic replies/follow-ups require a verified
sender direction and a stable message ID. This does not prove delivery or prevent suspension.

## Chat thread synchronization

Marketplace inbox rows can open a floating chat without changing the page URL. Both dashboard
synchronization and the automatic sync path now resolve button rows through the panel's
**Chat settings → Open in Messenger** link. The observed row must be unique, its buyer/topic must
match the sole visible composer, and the resulting URL must be a valid Facebook thread URL.
Changed or ambiguous rows abort synchronization instead of guessing a thread. Opening panels can
mark conversations as read. Synchronization does not type or send messages.

## Resolving a chat attempt after manual verification

Automatic replies, follow-ups, and dashboard sends reserve the account/thread before Enter.
`submitted` means Enter completed and the composer cleared; it does not prove delivery. A
`submitted` or `unverified` attempt blocks further reserved sends on that account/thread.
Follow-up counters count observed submissions, not delivery. Dashboard follow-ups stop before the
next account if a result is ambiguous and do not insert an unverified outgoing message into the
stored conversation. Automation events use the existing operational success/failure column;
`metadata.status = "submitted"` with `deliveryVerified = false` explicitly distinguishes an observed
submit from verified delivery.

After independently checking the exact sender, thread, message, and time in Facebook, an operator
may record that the message really was sent:

```sh
node scripts/resolve-chat-attempt.js <account-id> "<facebook-thread-url>"
```

The command requires interactive confirmation and never sends or deletes a message. The database
stores a hash, not the message text; use your own evidence to identify the attempt. Do not confirm
if the message is missing or the result remains uncertain. There is no automatic retry or resolution
for an attempt believed not sent. A previously confirmed incoming-message hash remains blocked, and
existing historical messages are not covered by the new reservations. These protections have not
yet been verified end to end on Facebook; Chat automation should not be used unattended.

## Resolving an uncertain viral master

A pending master reservation blocks automatic reposting after an ambiguous Feed publish.
First inspect the Facebook post yourself: verify the sender, complete description, photos,
posting time, and permalink against the pending attempt. Do not resolve it if unsure.
Then run interactively from the project root:

```sh
node scripts/resolve-viral-master.js <listing-id> "<facebook-post-url>"
```

The script shows the listing, account, reservation time (UTC), and URL. Confirm only after
checking them; it records the URL without publishing or sharing. It does not verify the
Facebook post for you, and it refuses to overwrite an existing master URL. If no matching
post can be established, keep the reservation pending; do not create another post blindly.

---

## Code quality

Run these commands from the project root:

- `pnpm run format` formats application source, tests, and scripts with Prettier.
- `pnpm run format:check` checks formatting without changing files.
- `pnpm run lint` runs the backend and script ESLint rules.
- `pnpm run lint:client` runs the React dashboard's ESLint rules.
- `pnpm run typecheck` runs TypeScript (`checkJs`) static type-checking with `tsc --noEmit`.
- `pnpm run build:client` builds the React dashboard production bundle.
- `pnpm exec jest --runInBand --forceExit` runs the automated tests.
- `pnpm run check` runs format, lint, client lint, typecheck, and the full Jest suite.

Keep comments focused on non-obvious decisions and workflow boundaries. Runtime data,
browser profiles, uploaded assets, and scratch files are outside the formatting scope.

---

<div align="center">
  Crafted by <a href="https://github.com/zulilmiihsn"><strong>Zul Ilmi Ihsan</strong></a> • AI Product Engineer
</div>
