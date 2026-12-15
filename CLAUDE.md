# CLAUDE.md — Automation Post

Read `AGENTS.md` first for architecture, hard safety invariants, file-lookup map, and Windows PowerShell 5.1 rules.

## Project Essentials

- **Stack**: Local-first 4-channel automation workstation (**Facebook**, **Threads**, **Instagram**, **X**) using Playwright Stealth, Node.js + Express 5 (`127.0.0.1:3000`), SQLite (`better-sqlite3` WAL), React 19 + Vite 8, plus optional Cloudflare Worker (`workers/threads-publisher`).
- **Terminal AI Agent CLI (use this instead of raw curl)**:
  - `node scripts/agent-cli.js status` — check server health, queue lock, and linked accounts
  - `node scripts/agent-cli.js help` — full command list (products, posts, affiliate, inbox, DM, Threads/X search, upload)
  - Use `--json-file=<path>` on Windows PowerShell 5.1 for multiline/JSON payloads.
- **Key docs**:
  - `AGENTS.md` — primary agent guide, CLI quickstart, zero-fallback invariants, low-RAM policy, and file map
  - `docs/API_AGENT_GUIDE.md` — full CLI & HTTP API manual (live JSON: `GET /api/agent-manifest`)
  - `docs/CHANNEL_MATRIX.md` — per-channel capabilities, executor types, and verification status
  - `docs/ROADMAP_REVAMP.md` — locked 3-space revamp blueprint (Jualan, Bank Konten, Affiliate)
- **Verification**:
  - Fast check: `pnpm run verify:fast`
  - Client build: `pnpm run build:client`
  - Full CI check: `pnpm run check`
- **Windows PowerShell 5.1**: Never use `&&` or `||` in shell commands. Use `; if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }`. Use `node` for server/SQLite scripts.

<!-- rtk-instructions v2 -->
## RTK (Rust Token Killer) - Token-Optimized Commands

**Always prefix shell commands with `rtk`**. If RTK has a dedicated filter, it uses it; otherwise it passes through unchanged.

In PowerShell 5.1, prefix each command in a `;`-separated sequence:
```powershell
rtk git status
rtk pnpm run verify:fast
```

### Common RTK Workflows

- **Build & Lint**: `rtk tsc`, `rtk lint`, `rtk prettier --check`, `rtk pnpm run verify:fast`
- **Tests**: `rtk test <cmd>`, `rtk pnpm run test:worker`
- **Git**: `rtk git status`, `rtk git diff`, `rtk git log`, `rtk git add`, `rtk git commit`, `rtk git branch`
- **Package Managers**: `rtk pnpm list`, `rtk pnpm install`, `rtk npm run <script>`
- **Files & Analysis**: `rtk ls <path>`, `rtk grep <pattern>`, `rtk find <pattern>`, `rtk err <cmd>`, `rtk summary <cmd>`
- **Meta**: `rtk gain`, `rtk proxy <cmd>`
<!-- /rtk-instructions -->
