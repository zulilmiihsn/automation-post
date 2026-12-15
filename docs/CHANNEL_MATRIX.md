# Channel Capability Matrix

Honest inventory of implemented capabilities across all 4 channels (5 execution paths) as verified from `src/web/routes/api.js`, `src/services/*`, `scripts/*`, and `workers/threads-publisher`.

## Capability Comparison

| Capability | Facebook | Threads (Browser) | Threads (Worker) | Instagram | X (Twitter) |
| --- | --- | --- | --- | --- | --- |
| **Executor** | Local Playwright Stealth | Local Playwright Stealth | Cloudflare Worker (Official Threads API + D1 + R2) | Local Playwright Stealth | Local Playwright Stealth |
| **Accounts & Auth** | Multi-account Chrome profiles (`profiles/<acc>`), manual login via dashboard | Multi-account Chrome profiles (`profiles/threads_accounts/<id>`), manual login verified via `/settings` | Single Meta App OAuth (`/auth/start`, `/auth/callback`), auto token refresh (<7d) | Multi-account Personal & Business profiles (`profiles/instagram_accounts/<id>`), verified via `/accounts/edit/` | Multi-account Chrome profiles (`profiles/x_accounts/<id>`), manual login (`--login`) |
| **Publish Text** | Feed post (Viral Master) | Supported (from active listing, optional `--no-image`) | Supported (max 500 chars via `/queue`) | Not supported (feed requires image) | Supported (from active listing, 280-char formatting) |
| **Publish Image** | Marketplace listing (multi-photo), Viral Share, Comment photo | Supported (first valid image in `assets/`) | Supported via public R2 `image_url` | Supported (required; image from `assets/`) | Supported (image from `assets/`) |
| **Marketplace / Sundul** | Marketplace post, Viral Share to Groups, Sundul auto-bump | No | No | No | No |
| **Schedule** | Recurring cron (`schedulerService`, `/api/schedules`) | One-shot schedule (`threadsScheduler`, fingerprint check) | Cloudflare Cron (`*/15 * * * *`, 1 item/tick, 250/24h cap) | One-shot schedule (`instagramScheduler`, WITA, fingerprint check) | One-shot schedule (`xScheduler`, fingerprint check) |
| **Search / Prospek** | Group/feed scraper (`scraperService`), Groq/NIM FB agent (`groqFbAgent.js`) | Keyword/goal search & AI agent (`threadsSearch`, `threadsAgent`, `/api/threads/searches`) | No | No | Search tweets + buyer-intent scoring (`searchXBuyerPosts`, `/api/x/search`) |
| **Reply / Comment** | Comment Attack (post or top-level `comment_id`, no nested `reply_comment_id`) | Auto promo self-reply after verified listing post + reply sync + agent interaction | API scopes exist; worker primarily handles queue publish | No | AI reply draft + guarded reply to post (`/api/x/replies/draft`, `/api/x/replies`) |
| **DM Inbox & Send** | Messenger Chat sync, manual send, AI draft & approve (`/api/chat/*`) | Threads DM sync, manual send (`/api/threads/dm/*`) | No | Instagram DM sync, manual send (`/api/instagram/threads*`, `/api/instagram/send`) | X DM sync, manual send (`/api/x/dm/*`) |
| **AI Follow-up** | Chat follow-up + agent planner (`chatReplyService`, `chatAgentPlanner`) | DM follow-up (`/api/threads/dm/followup`) | No | DM follow-up (max 2, 2-day gap, `/api/instagram/followup`) | DM follow-up (`/api/x/dm/followup`) |
| **Analytics / Insights** | Activity stats, listing stats, daily reports (`/api/analytics/*`, `/api/reports/*`) | Post & reply history only | Quota & queue status (`/quota`, `/queue`) | Public like/comment snapshot capture (`/api/instagram/analytics`, `/api/instagram/metrics/capture`; not official Meta Insights) | Post, search, and reply history only |

## Key Files Per Channel

- **Facebook**: `main.js`, `src/core/orchestrator.js`, `src/core/orchestrator/*.js`, `src/services/marketplace/*.js`, `src/services/feedService.js`, `src/services/shareService.js`, `src/services/commentService.js`, `src/services/chatService.js`, `scripts/sundul.js`, `scripts/scraper.js`, `scripts/groqFbAgent.js`, `src/web/controllers/{Account,Listing,Automation,Agent,Chat,Group,Schedule,Analytics}Controller.js`.
- **Threads (Browser)**: `scripts/threads.js`, `scripts/threads-search.js`, `scripts/threads-replies.js`, `scripts/threads-interaction-check.js`, `src/services/threadsBrowser.js`, `src/services/threadsContent.js`, `src/services/threadsDm.js`, `src/services/threadsScheduler.js`, `src/services/threadsAgent.js`, `src/web/controllers/{Threads,ThreadsDm}Controller.js`, `src/web/services/threads*Store.js`.
- **Threads (Worker)**: `workers/threads-publisher/src/index.js`, `workers/threads-publisher/migrations/0001_init.sql`, `workers/threads-publisher/wrangler.toml`, `scripts/push-threads.js`.
- **Instagram**: `scripts/instagram.js`, `src/services/instagramBrowser.js`, `src/services/instagramContent.js`, `src/services/instagramDm.js`, `src/services/instagramScheduler.js`, `src/web/controllers/InstagramController.js`, `src/web/services/instagram*Store.js`.
- **X (Twitter)**: `scripts/x.js`, `src/services/xBrowser.js`, `src/services/x/*.js`, `src/services/xContent.js`, `src/services/xDm.js`, `src/services/xDm/*.js`, `src/services/xScheduler.js`, `src/web/controllers/{X,XDm}Controller.js`, `src/web/services/x*Store.js`.

## Verification Status & Honesty Notes

- **Automated local checks**: All 5 paths have Jest / Node test coverage (`pnpm run check`, `pnpm run test:viral`, `pnpm run test:worker`) verifying store contracts, parsers, API validation, reservations, and DOM fixture scripts.
- **No blind delivery guarantee**: Local tests do not prove live platform acceptance. Across all browser channels, `submitted` means the click/Enter completed; only permalink/DOM proof promotes a post to `published`. Ambiguous outcomes are recorded as `unverified`, halt the batch, and require manual operator inspection.
- **Unattended caution**: Facebook Chat, Comment Attack, Viral Share, Instagram, Threads, and X browser flows rely on live web selectors that platforms can change without notice. Never bypass checkpoints, 2FA, or PIN recovery.
