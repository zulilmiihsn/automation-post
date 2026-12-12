# Chat: offline validation and observed limits

## Scope

This work uses saved logs, reconstructed DOM fixtures, mocked pages and local headless Chromium
with no Facebook profile. It does not open Facebook, send messages, resolve real reservations,
change account settings or retry previous attempts. The controlled scripts in `scratch/` include
real-send scripts: they are evidence, not a test suite, and must not be rerun.

## Evidence reviewed

| Saved evidence | Observation | Implementation consequence |
| --- | --- | --- |
| `scratch/chat-customer-followup-ready.log` | One observed submission, Facebook Sent label, exact text visible after reopening | Preserve `submitted` as an operational observation, not delivery/read confirmation |
| `scratch/chat-owned-auto-and-draft-test.log` | Sidebar text containing `Anda:` was misclassified as our reply; draft was preserved | Sidebar previews are discovery hints only; draft must not be overwritten |
| `scratch/chat-owned-incoming-shape.log` | Author label empty despite a stable `data-message-id`; multiple nested presentation wrappers | Empty author remains unknown, never infer direction from placement; bind nested wrappers to one message |
| `scratch/chat-marketplace-owned-question-once-2.log` | Form text mismatch stopped before the Send click | Verify exact inserted text; do not submit a changed form |
| `scratch/chat-owned-member-label-readonly-2.log` and `scratch/chat-owned-member-label-stop.png` | Navigation reached checkpoint and profile suspension | Detect blocked navigation before waiting for a composer; stop the chat cycle |

The suspension screen did not establish the precise cause. Offline code changes cannot explain,
reverse or prevent a Facebook enforcement decision.

## Invariants

- Only validated Facebook thread URLs may be used for normal dashboard, inbox and follow-up sends.
  New-conversation/profile tests are not an alternate production sending path.
- A unique visible textbox, no existing draft, valid nonempty text (at most 1000 characters), and
  reservation/status callbacks are required before a send attempt.
- Reserve **before typing**. A rejected reservation must not create a new draft.
- Check readiness and thread identity again after reservation and after asynchronous pre-Enter work.
- Automatic replies and follow-ups require a verified direction and a stable Facebook message ID.
  In the Indonesian Marketplace inbox, read the sender from the message container's
  own `aria-label` inside the active conversation log (`Pukul …, <sender>: …`).
  If the sender has not rendered yet, poll the same log for up to eight seconds
  while checking the thread URL. A persistently empty sender remains unknown.
  Recheck the last message before reservation and after typing; a new ID with identical text cancels.
- Exactly one Enter per reserved attempt. Any failure after reservation leaves the attempt blocked,
  even when Enter was not reached. Do not infer safe retry from a blank textbox.
- `submitted` requires a connected cleared composer, unchanged thread, one visible textbox and
  successful status recording. It does not establish acceptance, delivery, visibility on another
  device or reading by a recipient.
- PIN recovery is manual-only. Stored PIN values are not typed, logged or removed. No recovery link,
  guessed password/numeric field, confirmation button or Enter fallback is used automatically.
- Login/checkpoint/security redirects and observed restriction/PIN UI block the action. Automatic
  chat cycles stop on blocked/failed inbox results before follow-ups or another account.
- Confirmed reservations cannot be downgraded by ordinary status updates. Manual confirmation is
  separate, requires independent evidence, and does not make the same incoming hash reusable.
- Short, long and non-text identified messages are not silently discarded so an older message
  cannot incorrectly become the latest. Non-text content that cannot be verified remains unknown.
- Dashboard reads omit ambiguous/duplicate-text messages, report incomplete history, and exclude
  that history from automatic agent candidate selection. Historical stored guesses are not repaired
  or deleted by this change.

## Offline proof

- `tests/chatOfflineFlows.test.js`: complete automatic/follow-up paths with mocked pages and an
  in-memory reservation ledger. Covers one submission plus stale-history duplicate blocking,
  an incoming message during AI generation, missing sender/ID, existing draft, checkpoint,
  timeout after Enter, changed target/draft during reservation and status-write failure.
- `tests/chatSafety.test.js`: shared send guards, changed-message ID, detached textbox, changed URL,
  exact-name matching, PIN and restriction gates, nested wrappers and reconstructed observed DOM.
- `tests/fixtures/chat-observed-dom.html`: sanitized reconstruction, not private Facebook HTML.
- `tests/chatThreadReadSafety.test.js`: incomplete dashboard reads never invent a sender.
- `tests/chatFollowupStatus.test.js`: submission accounting and stop-on-ambiguity propagation.
- `tests/database.test.js`: persistent duplicate blocking and confirmation compare-and-set rules.

Run only the repository's Jest tests. Local Chromium tests use generated pages, not account profiles.
No live-test command is provided here.

## Remaining external limits

The empty Facebook author label is **not solved** by offline testing. Such messages remain skipped.
PIN recovery and delivery cannot be verified offline. No additional live sending is authorized by
these changes; all prior ambiguous attempts retain their reservations.

Thread storage still uses account + observed buyer + topic as its legacy key; conflicting URLs are
rejected, not silently merged. Historical aliases or differently named copies of a thread require
manual reconciliation. Reservation hashes remain text-based for compatibility with existing rows;
distinct identical incoming texts can conservatively remain blocked. There is no automatic release
or negative-outcome retry mechanism. Unknown Facebook UI variants stop instead of guessing.

Do not describe this as fully verified production automation or as protection against suspension.
