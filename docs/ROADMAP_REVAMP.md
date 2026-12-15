# Roadmap Revamp Blueprint (Locked)

This document locks the product architecture, UI standards, and phased delivery plan for revamping **Automation Post** into a clean, operator-friendly multi-channel workstation.

## 1. Information Architecture: 3 Strictly Separated Spaces

There is **NO mixed "Semua" bucket**. Every workflow lives in one of three isolated spaces with its own data model, queue intent, and metrics:

1. **Jualan** (Commerce & Inventory)
   - Scope: Product catalog (`listings`), photo gallery, Facebook Marketplace publishing, Viral Share to Groups, Sundul auto-bump, and public catalog feed (`/api/catalog`).
   - Goal: Move inventory fast with strict duplicate and budget controls.

2. **Bank Konten** (Growth & Editorial Stock)
   - Scope: Stock of human-researched posts stored independently of product listings.
   - Required fields per item: media thumbnail/assets, copy/caption, target account, target channel (`facebook`, `threads`, `instagram`, `x`), scheduled timestamp, and strict status (`draft`, `ready`, `scheduled`, `posting`, `published`, `unverified`, `failed`).
   - Goal: Queue high-signal organic growth content across accounts without polluting the Jualan product catalog.

3. **Affiliate** (Monetization & Playbooks)
   - Scope: **Link Vault** (curated affiliate links, merchant/program metadata, UTM/shortlink tracking, disclosure text) paired with **4 dedicated playbooks**:
     1. **Post + Self-Reply**: Publish a value post first; once permalink is verified `published`, attach affiliate link in a single guarded self-reply.
     2. **Reply Prospek**: Search/score high-intent buyer or recommendation threads (Threads/X) and draft contextual human-approved replies containing a vault link.
     3. **Quote / Share**: Amplify existing posts across channels using quote-post or share adapters with affiliate CTA.
     4. **DM CTA**: Respond to opt-in / inbound buyer DMs with a tracked vault link after verifying sender direction.
   - Future extension: **AI Agentic Affiliate** discovery & curation (agent discovers trending products/opportunities and proposes Link Vault + playbook drafts for explicit human approval before any public action).

## 2. Visual-First, Minimal-Text UI Standard

- **Scan in 2 seconds**: Lead with media thumbnails, crisp channel icons (FB, Threads, IG, X), and color-coded status dots (`published`, `scheduled`, `unverified`, `failed`).
- **1-2 word actions**: Buttons use concrete verbs (`Post`, `Jadwalkan`, `Sinkron`, `Balas`, `Hentikan`). No paragraphs or explanatory walls of text inside workspace cards.
- **Generous whitespace & clear hierarchy**: Avoid dense card grids and mixed-channel stat totals. Each space renders only its own metrics and controls.
- **Safe tactile feedback**: Skeleton loading states, explicit empty/error states, and clear confirmation before destructive or public-posting actions.

## 3. Phased Delivery Milestones

### Gelombang 1 — Foundation, Cleanup & One-Click Ops (Current)
- Phase 0 UI/code cleanup and dead-path removal.
- Windows One-Click Launcher & System Tray (`Launch-AutomationPost.vbs`, `scripts/launch.ps1`, Desktop shortcut installer).
- Agentic AI-ready repository docs (`AGENTS.md`, `CLAUDE.md`, `docs/CHANNEL_MATRIX.md`, `docs/ROADMAP_REVAMP.md`).
- Standardized `package.json` CLI scripts (`x:login`, `x:post`, `verify:fast`, `launch`, `launch:shortcut`).

### Gelombang 2 — Bank Konten, Unified Inbox & Visual Redesign
- SQLite schema, stores, controllers, and scheduler adapters for **Bank Konten** (decoupled from `listings`).
- **Unified Inbox** view across Facebook Messenger, Threads DM, Instagram DM, and X DM while preserving strict per-channel identity/direction verification.
- Dashboard navigation & visual-first redesign enforcing the 3-space split (Jualan | Bank Konten | Affiliate).

### Gelombang 3 — Affiliate Vault, Quote Adapters & AI Agentic Affiliate
- **Affiliate Link Vault** CRUD + usage/click/post history tracking.
- End-to-end execution for all 4 playbooks, including dedicated Quote/Share adapters on Threads and X.
- **AI Agentic Affiliate** discovery & curation workflow (read-only research + draft queue -> human review -> guarded publish).

## 4. Non-Negotiable Safety Rules (All Phases)

Every new feature in Gelombang 1-3 must preserve existing invariants:
- Reserve-before-submit in SQLite before any public click/Enter.
- Fail-closed verification; zero automatic retry after `submitted` or `unverified`.
- Global `QueueService` single-browser lock (6GB RAM safe).
- Manual headful login only; never bypass CAPTCHA, 2FA, or PIN gates.
