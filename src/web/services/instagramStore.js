const fs = require("fs-extra");
const path = require("node:path");
const { db } = require("./database");
const { rootDir, instagramProfilesDir } = require("./storagePaths");
const { removeProfileAvatar } = require("../../utils/profileAvatar");

const POST_STATUSES = new Set(["posting", "published", "unverified", "failed", "skipped"]);
const ACCOUNT_TYPES = new Set(["personal", "business"]);

function clamp(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.trunc(number), min), max);
}

function parseAccount(row) {
  if (!row) return null;
  return { ...row, linked: !!row.linked, is_active: !!row.is_active };
}

function nextAccountId() {
  const ids = db
    .prepare("SELECT id FROM instagram_accounts")
    .all()
    .map((row) => row.id);
  if (fs.existsSync(instagramProfilesDir)) {
    ids.push(
      ...fs
        .readdirSync(instagramProfilesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name),
    );
  }
  const max = [...new Set(ids)].reduce((current, id) => {
    const match = String(id).match(/^instagram_(\d+)$/);
    return match ? Math.max(current, Number(match[1])) : current;
  }, 0);
  return `instagram_${max + 1}`;
}

function listInstagramAccounts() {
  return db.prepare("SELECT * FROM instagram_accounts ORDER BY id ASC").all().map(parseAccount);
}

function getInstagramAccount(id) {
  return parseAccount(db.prepare("SELECT * FROM instagram_accounts WHERE id = ?").get(String(id)));
}

function addInstagramAccount(name, accountType = "personal") {
  const id = nextAccountId();
  const safeName =
    String(name || id)
      .trim()
      .slice(0, 100) || id;
  const type = ACCOUNT_TYPES.has(accountType) ? accountType : "personal";
  db.prepare(
    `INSERT INTO instagram_accounts (id, name, profile, account_type, linked, is_active)
     VALUES (?, ?, ?, ?, 0, 1)`,
  ).run(id, safeName, `profiles/instagram_accounts/${id}`, type);
  return getInstagramAccount(id);
}

function updateInstagramAccount(id, updateFn) {
  const row = db.prepare("SELECT * FROM instagram_accounts WHERE id = ?").get(String(id));
  if (!row) return false;
  const account = parseAccount(row);
  updateFn(account);
  db.prepare(
    `UPDATE instagram_accounts
     SET name = ?, profile = ?, account_type = ?, username = ?, linked = ?, is_active = ?, last_error = ?
     WHERE id = ?`,
  ).run(
    String(account.name || row.name).slice(0, 100),
    account.profile || row.profile,
    ACCOUNT_TYPES.has(account.account_type) ? account.account_type : row.account_type,
    account.username ? String(account.username).slice(0, 100) : null,
    account.linked ? 1 : 0,
    account.is_active ? 1 : 0,
    account.last_error ? String(account.last_error).slice(0, 1000) : null,
    String(id),
  );
  return true;
}

function markInstagramAccountLogin(id, { username = null, avatarUrl = null } = {}) {
  if (username && !/^[a-z0-9._]{1,30}$/i.test(String(username)))
    throw new Error("Username Instagram tidak valid.");
  const cleanAvatar =
    typeof avatarUrl === "string" && avatarUrl.trim() ? avatarUrl.trim().slice(0, 500) : null;
  db.prepare(
    `UPDATE instagram_accounts
     SET linked = 1,
         username = COALESCE(?, username),
         avatar_url = COALESCE(NULLIF(?, ''), avatar_url),
         last_login_at = CURRENT_TIMESTAMP,
         last_error = NULL
     WHERE id = ?`,
  ).run(username ? String(username) : null, cleanAvatar, String(id));
  return true;
}

function toggleInstagramAccount(id, isActive) {
  const result = db
    .prepare("UPDATE instagram_accounts SET is_active = ? WHERE id = ?")
    .run(isActive ? 1 : 0, String(id));
  if (result.changes === 0) return null;
  return getInstagramAccount(id);
}

function logoutInstagramAccount(id) {
  const account = getInstagramAccount(id);
  if (!account) return null;
  if (account.profile && !path.isAbsolute(account.profile)) {
    const target = path.resolve(rootDir, account.profile);
    const base = path.resolve(instagramProfilesDir);
    if (target.startsWith(`${base}${path.sep}`)) {
      fs.removeSync(target);
    }
  }
  if (account.avatar_url) removeProfileAvatar(account.avatar_url);
  db.prepare(
    `UPDATE instagram_accounts
     SET linked = 0, username = NULL, avatar_url = NULL, last_error = NULL
     WHERE id = ?`,
  ).run(String(id));
  return getInstagramAccount(id);
}

function markInstagramAccountError(id, error) {
  db.prepare("UPDATE instagram_accounts SET last_error = ? WHERE id = ?").run(
    String(error || "").slice(0, 1000) || null,
    String(id),
  );
  return true;
}

function deleteInstagramAccount(id) {
  const account = getInstagramAccount(id);
  if (!account) return false;
  db.prepare("DELETE FROM instagram_accounts WHERE id = ?").run(String(id));
  if (account.profile && !path.isAbsolute(account.profile)) {
    const target = path.resolve(rootDir, account.profile);
    const base = path.resolve(instagramProfilesDir);
    if (target.startsWith(`${base}${path.sep}`)) {
      fs.removeSync(target);
    }
  }
  if (account.avatar_url) removeProfileAvatar(account.avatar_url);
  return true;
}

function recordInstagramAttempt({ accountId, listingId = null, caption, imagePath = null }) {
  const result = db
    .prepare(
      `INSERT INTO instagram_posts (account_id, listing_id, caption, image_path, status)
       VALUES (?, ?, ?, ?, 'posting')`,
    )
    .run(
      String(accountId),
      listingId == null ? null : Number(listingId),
      String(caption || "").slice(0, 2200),
      imagePath ? String(imagePath).slice(0, 1000) : null,
    );
  return Number(result.lastInsertRowid);
}

function wasRecentlyPostedInstagram(accountId, listingId, days = 7) {
  if (listingId == null) return false;
  const safeDays = clamp(days, 7, 1, 90);
  const row = db
    .prepare(
      `SELECT 1 AS found FROM instagram_posts
       WHERE account_id = ? AND listing_id = ?
         AND (status IN ('unverified', 'posting')
              OR (status = 'published' AND COALESCE(posted_at, attempted_at) >= datetime('now', ?)))
       LIMIT 1`,
    )
    .get(String(accountId), Number(listingId), `-${safeDays} days`);
  return Boolean(row);
}

const claimAttemptTransaction = db.transaction((attempt, force) => {
  if (attempt.scheduleId) {
    const schedule = db
      .prepare(
        `SELECT 1 FROM instagram_schedules
         WHERE id = ? AND status = 'running' AND account_id = ? AND listing_id = ?`,
      )
      .get(attempt.scheduleId, String(attempt.accountId), Number(attempt.listingId));
    if (!schedule) throw new Error("Jadwal Instagram tidak aktif atau tidak cocok.");
  }
  const unresolved =
    attempt.listingId != null &&
    db
      .prepare(
        `SELECT 1 FROM instagram_posts WHERE account_id = ? AND listing_id = ?
         AND status IN ('posting', 'unverified') LIMIT 1`,
      )
      .get(String(attempt.accountId), Number(attempt.listingId));
  if (unresolved || (!force && wasRecentlyPostedInstagram(attempt.accountId, attempt.listingId)))
    return null;
  const id = recordInstagramAttempt(attempt);
  if (attempt.scheduleId)
    db.prepare("UPDATE instagram_schedules SET post_id = ? WHERE id = ?").run(
      id,
      attempt.scheduleId,
    );
  return id;
});

function claimInstagramAttempt(attempt, { force = false } = {}) {
  return claimAttemptTransaction.immediate(attempt, force);
}

function markInstagramPost(id, { status = "published", postUrl = null, error = null } = {}) {
  const safeStatus = POST_STATUSES.has(status) ? status : "failed";
  // posted_at is a submit outcome timestamp: a pre-submit failure is finished
  // but was never posted, so it stays null and only attempted_at records it.
  db.prepare(
    `UPDATE instagram_posts
     SET status = ?, post_url = ?, error = ?,
         posted_at = CASE WHEN ? = 'failed' THEN NULL ELSE CURRENT_TIMESTAMP END
     WHERE id = ?`,
  ).run(
    safeStatus,
    postUrl ? String(postUrl).slice(0, 1000) : null,
    error ? String(error).slice(0, 1000) : null,
    safeStatus,
    Number(id),
  );
  return true;
}

function markInstagramPostFailed(id, error) {
  return markInstagramPost(id, { status: "failed", error });
}

function getInstagramPost(id) {
  return db.prepare("SELECT * FROM instagram_posts WHERE id = ?").get(Number(id)) || null;
}

function listInstagramPosts({ accountId = null, limit = 50 } = {}) {
  const safeLimit = clamp(limit, 50, 1, 200);
  if (accountId) {
    return db
      .prepare(
        "SELECT * FROM instagram_posts WHERE account_id = ? ORDER BY attempted_at DESC LIMIT ?",
      )
      .all(String(accountId), safeLimit);
  }
  return db
    .prepare("SELECT * FROM instagram_posts ORDER BY attempted_at DESC LIMIT ?")
    .all(safeLimit);
}

function reserveInstagramDm(accountId, threadUrl, incomingHash) {
  if (!accountId || !threadUrl || !incomingHash) return false;
  return Boolean(
    db
      .prepare(
        `INSERT OR IGNORE INTO instagram_dm_attempts (account_id, thread_url, incoming_hash)
         SELECT ?, ?, ? WHERE NOT EXISTS (
           SELECT 1 FROM instagram_dm_attempts
           WHERE account_id = ? AND thread_url = ? AND status IN ('unverified', 'submitted')
         )`,
      )
      .run(accountId, threadUrl, incomingHash, accountId, threadUrl).changes,
  );
}

function updateInstagramDmAttempt(accountId, threadUrl, incomingHash, status) {
  if (!["unverified", "submitted", "confirmed"].includes(status)) return false;
  return Boolean(
    db
      .prepare(
        `UPDATE instagram_dm_attempts SET status = ?
         WHERE account_id = ? AND thread_url = ? AND incoming_hash = ?
           AND status IN ('unverified', 'submitted')`,
      )
      .run(status, accountId, threadUrl, incomingHash).changes,
  );
}

function upsertInstagramThread({ accountId, buyer, topic = "", href = "", lastMessage = "" }) {
  const account = String(accountId);
  const url = String(href);
  const identity = url.match(/^https:\/\/www\.instagram\.com\/direct\/t\/([A-Za-z0-9_-]+)\/$/);
  if (!identity || typeof buyer !== "string" || !buyer.trim())
    throw new Error("Identitas thread Instagram tidak valid.");
  const message = String(lastMessage || "").slice(0, 500);
  return db
    .transaction(() => {
      // Reuse the identity already attached to this URL so replies do not create
      // a second thread when the caller only knows the numeric thread id.
      const matches = db
        .prepare("SELECT key FROM instagram_threads WHERE account_id = ? AND href = ? LIMIT 2")
        .all(account, url);
      if (matches.length > 1)
        throw new Error("URL thread Instagram terhubung ke beberapa riwayat.");
      const [existing] = matches;
      if (existing) {
        if (message)
          db.prepare(
            `UPDATE instagram_threads
           SET last_message = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?`,
          ).run(message, existing.key);
        else
          db.prepare(
            "UPDATE instagram_threads SET updated_at = CURRENT_TIMESTAMP WHERE key = ?",
          ).run(existing.key);
        return existing.key;
      }
      // Same display name on different conversations: keep both keyed by thread id.
      const key = JSON.stringify([account, identity[1]]);
      db.prepare(
        `INSERT INTO instagram_threads (key, account_id, buyer, topic, href, last_message, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      ).run(key, account, buyer.trim(), topic, url, message);
      return key;
    })
    .immediate();
}

function listInstagramThreads({ accountId = null, limit = 50 } = {}) {
  const safeLimit = clamp(limit, 50, 1, 200);
  if (accountId) {
    return db
      .prepare(
        "SELECT * FROM instagram_threads WHERE account_id = ? ORDER BY updated_at DESC LIMIT ?",
      )
      .all(String(accountId), safeLimit);
  }
  return db
    .prepare("SELECT * FROM instagram_threads ORDER BY updated_at DESC LIMIT ?")
    .all(safeLimit);
}

function addInstagramMessage(
  key,
  sender,
  text,
  { messageId = null, directionVerified = false, sentAt = null } = {},
) {
  if (!text || !String(text).trim()) return null;
  const id = messageId ? String(messageId).slice(0, 200) : null;
  // Sync can replay the same thread; keep one row per Instagram message id.
  const result = db
    .prepare(
      `INSERT INTO instagram_messages
       (thread_key, sender, text, message_id, direction_verified, sent_at)
       SELECT ?, ?, ?, ?, ?, ?
       WHERE ? IS NULL OR NOT EXISTS (
         SELECT 1 FROM instagram_messages WHERE thread_key = ? AND message_id = ?
       )`,
    )
    .run(
      key,
      sender,
      String(text).slice(0, 2000),
      id,
      directionVerified ? 1 : 0,
      sentAt ? String(sentAt).slice(0, 60) : null,
      id,
      key,
      id,
    );
  if (!result.changes) return null;
  db.prepare(
    "UPDATE instagram_threads SET last_message = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?",
  ).run(String(text).slice(0, 500), key);
  return Number(result.lastInsertRowid);
}

function getInstagramMessages(key, limit = 50) {
  return db
    .prepare("SELECT * FROM instagram_messages WHERE thread_key = ? ORDER BY id DESC LIMIT ?")
    .all(key, clamp(limit, 50, 1, 200))
    .map((row) => ({ ...row, direction_verified: !!row.direction_verified }))
    .reverse();
}

function getInstagramFollowupCandidates({
  maxFollowups = 2,
  days = 2,
  limit = 3,
  accountId = null,
} = {}) {
  const safeMax = clamp(maxFollowups, 2, 1, 10);
  const safeWindow = `-${clamp(days, 2, 1, 30)} days`;
  const safeLimit = clamp(limit, 3, 1, 20);
  if (accountId) {
    return db
      .prepare(
        `SELECT * FROM instagram_threads
         WHERE account_id = ?
           AND status = 'open'
           AND followup_count < ?
           AND COALESCE(followup_at, updated_at) <= datetime('now', ?)
         ORDER BY updated_at ASC LIMIT ?`,
      )
      .all(String(accountId), safeMax, safeWindow, safeLimit);
  }
  return db
    .prepare(
      `SELECT * FROM instagram_threads
       WHERE status = 'open'
         AND followup_count < ?
         AND COALESCE(followup_at, updated_at) <= datetime('now', ?)
       ORDER BY updated_at ASC LIMIT ?`,
    )
    .all(safeMax, safeWindow, safeLimit);
}

function bumpInstagramFollowup(key) {
  db.prepare(
    `UPDATE instagram_threads
     SET followup_count = followup_count + 1, followup_at = CURRENT_TIMESTAMP
     WHERE key = ?`,
  ).run(key);
  return true;
}

function saveInstagramMetrics(accountId, postId, { likes = 0, comments = 0 } = {}) {
  const result = db
    .prepare(
      "INSERT INTO instagram_metrics (account_id, post_id, likes, comments) VALUES (?, ?, ?, ?)",
    )
    .run(
      String(accountId),
      postId == null ? null : Number(postId),
      clamp(likes, 0, 0, 100000000),
      clamp(comments, 0, 0, 100000000),
    );
  return Number(result.lastInsertRowid);
}

function getInstagramAnalytics({ accountId = null, limit = 50 } = {}) {
  const safeLimit = clamp(limit, 50, 1, 200);
  const rows = accountId
    ? db
        .prepare(
          `SELECT m.*, p.post_url, p.listing_id FROM instagram_metrics m
           LEFT JOIN instagram_posts p ON p.id = m.post_id
           WHERE m.account_id = ? ORDER BY m.captured_at DESC LIMIT ?`,
        )
        .all(String(accountId), safeLimit)
    : db
        .prepare(
          `SELECT m.*, p.post_url, p.listing_id FROM instagram_metrics m
           LEFT JOIN instagram_posts p ON p.id = m.post_id
           ORDER BY m.captured_at DESC LIMIT ?`,
        )
        .all(safeLimit);
  const totals = rows.reduce(
    (acc, row) => {
      acc.likes += Number(row.likes) || 0;
      acc.comments += Number(row.comments) || 0;
      return acc;
    },
    { likes: 0, comments: 0 },
  );
  const posts = accountId
    ? db
        .prepare(
          `SELECT status, COUNT(*) AS count FROM instagram_posts WHERE account_id = ? GROUP BY status`,
        )
        .all(String(accountId))
    : db.prepare("SELECT status, COUNT(*) AS count FROM instagram_posts GROUP BY status").all();
  const dm = accountId
    ? db
        .prepare(
          `SELECT status, COUNT(*) AS count FROM instagram_dm_attempts WHERE account_id = ? GROUP BY status`,
        )
        .all(String(accountId))
    : db
        .prepare("SELECT status, COUNT(*) AS count FROM instagram_dm_attempts GROUP BY status")
        .all();
  return {
    metrics: rows,
    totals,
    posts,
    dm,
  };
}

module.exports = {
  POST_STATUSES,
  ACCOUNT_TYPES,
  addInstagramAccount,
  addInstagramMessage,
  bumpInstagramFollowup,
  claimInstagramAttempt,
  deleteInstagramAccount,
  getInstagramAccount,
  getInstagramAccounts: listInstagramAccounts,
  getInstagramAnalytics,
  getInstagramFollowupCandidates,
  getInstagramMessages,
  getInstagramPost,
  listInstagramAccounts,
  listInstagramPosts,
  listInstagramThreads,
  logoutInstagramAccount,
  markInstagramAccountError,
  markInstagramAccountLogin,
  markInstagramPost,
  markInstagramPostFailed,
  reserveInstagramDm,
  saveInstagramMetrics,
  toggleInstagramAccount,
  updateInstagramAccount,
  updateInstagramDmAttempt,
  upsertInstagramThread,
  wasRecentlyPostedInstagram,
};
