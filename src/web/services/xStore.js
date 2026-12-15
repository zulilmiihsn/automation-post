const fs = require("fs-extra");
const path = require("node:path");
const { db } = require("./database");
const { rootDir, xProfilesDir } = require("./storagePaths");
const { removeProfileAvatar } = require("../../utils/profileAvatar");

const POST_STATUSES = new Set(["posting", "published", "unverified", "failed", "skipped"]);
const SEARCH_STATUSES = new Set(["completed", "failed", "stopped"]);
const REPLY_STATUSES = new Set(["unverified", "submitted", "failed"]);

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
    .prepare("SELECT id FROM x_accounts")
    .all()
    .map((row) => row.id);
  if (fs.existsSync(xProfilesDir)) {
    ids.push(
      ...fs
        .readdirSync(xProfilesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name),
    );
  }
  const max = [...new Set(ids)].reduce((current, id) => {
    const match = String(id).match(/^x_(\d+)$/);
    return match ? Math.max(current, Number(match[1])) : current;
  }, 0);
  return `x_${max + 1}`;
}

function listXAccounts() {
  return db.prepare("SELECT * FROM x_accounts ORDER BY id ASC").all().map(parseAccount);
}

function getXAccount(id) {
  return parseAccount(db.prepare("SELECT * FROM x_accounts WHERE id = ?").get(String(id)));
}

function addXAccount(name) {
  const id = nextAccountId();
  const safeName =
    String(name || id)
      .trim()
      .slice(0, 100) || id;
  db.prepare(
    `INSERT INTO x_accounts (id, name, profile, linked, is_active)
     VALUES (?, ?, ?, 0, 1)`,
  ).run(id, safeName, `profiles/x_accounts/${id}`);
  return getXAccount(id);
}

function updateXAccount(id, updateFn) {
  const row = db.prepare("SELECT * FROM x_accounts WHERE id = ?").get(String(id));
  if (!row) return false;
  const account = parseAccount(row);
  updateFn(account);
  db.prepare(
    `UPDATE x_accounts
     SET name = ?, profile = ?, username = ?, linked = ?, is_active = ?, last_error = ?
     WHERE id = ?`,
  ).run(
    String(account.name || row.name).slice(0, 100),
    account.profile || row.profile,
    account.username ? String(account.username).slice(0, 100) : null,
    account.linked ? 1 : 0,
    account.is_active ? 1 : 0,
    account.last_error ? String(account.last_error).slice(0, 1000) : null,
    String(id),
  );
  return true;
}

function markXAccountLogin(id, { username = null, avatarUrl = null } = {}) {
  if (username && !/^[a-z0-9_]{1,15}$/i.test(String(username)))
    throw new Error("Username X tidak valid.");
  const cleanAvatar =
    typeof avatarUrl === "string" && avatarUrl.trim() ? avatarUrl.trim().slice(0, 500) : null;
  db.prepare(
    `UPDATE x_accounts
     SET linked = 1,
         username = COALESCE(?, username),
         avatar_url = COALESCE(NULLIF(?, ''), avatar_url),
         last_login_at = CURRENT_TIMESTAMP,
         last_error = NULL
     WHERE id = ?`,
  ).run(username ? String(username) : null, cleanAvatar, String(id));
  return true;
}

function toggleXAccount(id, isActive) {
  const result = db
    .prepare("UPDATE x_accounts SET is_active = ? WHERE id = ?")
    .run(isActive ? 1 : 0, String(id));
  if (result.changes === 0) return null;
  return getXAccount(id);
}

function logoutXAccount(id) {
  const account = getXAccount(id);
  if (!account) return null;
  if (account.profile && !path.isAbsolute(account.profile)) {
    const target = path.resolve(rootDir, account.profile);
    const base = path.resolve(xProfilesDir);
    if (target.startsWith(`${base}${path.sep}`)) {
      fs.removeSync(target);
    }
  }
  if (account.avatar_url) removeProfileAvatar(account.avatar_url);
  db.prepare(
    `UPDATE x_accounts
     SET linked = 0, username = NULL, avatar_url = NULL, last_error = NULL
     WHERE id = ?`,
  ).run(String(id));
  return getXAccount(id);
}

function markXAccountError(id, error) {
  db.prepare("UPDATE x_accounts SET last_error = ? WHERE id = ?").run(
    String(error || "").slice(0, 1000) || null,
    String(id),
  );
  return true;
}

function deleteXAccount(id) {
  const account = getXAccount(id);
  if (!account) return false;
  db.prepare("DELETE FROM x_accounts WHERE id = ?").run(String(id));
  if (account.profile && !path.isAbsolute(account.profile)) {
    const target = path.resolve(rootDir, account.profile);
    const base = path.resolve(xProfilesDir);
    if (target.startsWith(`${base}${path.sep}`)) {
      fs.removeSync(target);
    }
  }
  if (account.avatar_url) removeProfileAvatar(account.avatar_url);
  return true;
}

function recordXAttempt({ accountId, listingId = null, text, imagePath = null }) {
  const result = db
    .prepare(
      `INSERT INTO x_posts (account_id, listing_id, text, image_path, status)
       VALUES (?, ?, ?, ?, 'posting')`,
    )
    .run(
      String(accountId),
      listingId == null ? null : Number(listingId),
      String(text || "").slice(0, 1000),
      imagePath ? String(imagePath).slice(0, 1000) : null,
    );
  return Number(result.lastInsertRowid);
}

function wasRecentlyPostedX(accountId, listingId, days = 7) {
  if (listingId == null) return false;
  const safeDays = clamp(days, 7, 1, 90);
  const row = db
    .prepare(
      `SELECT 1 AS found FROM x_posts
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
        `SELECT 1 FROM x_schedules
         WHERE id = ? AND status = 'running' AND post_id IS NULL AND account_id = ? AND listing_id = ?`,
      )
      .get(attempt.scheduleId, String(attempt.accountId), Number(attempt.listingId));
    if (!schedule) throw new Error("Jadwal X tidak aktif atau tidak cocok.");
  }
  const unresolved =
    attempt.listingId != null &&
    db
      .prepare(
        `SELECT 1 FROM x_posts WHERE account_id = ? AND listing_id = ?
         AND status IN ('posting', 'unverified') LIMIT 1`,
      )
      .get(String(attempt.accountId), Number(attempt.listingId));
  if (unresolved || (!force && wasRecentlyPostedX(attempt.accountId, attempt.listingId)))
    return null;
  const id = recordXAttempt(attempt);
  if (attempt.scheduleId)
    db.prepare("UPDATE x_schedules SET post_id = ? WHERE id = ?").run(id, attempt.scheduleId);
  return id;
});

function claimXAttempt(attempt, { force = false } = {}) {
  return claimAttemptTransaction.immediate(attempt, force);
}

function markXPost(id, { status = "published", postUrl = null, error = null } = {}) {
  const safeStatus = POST_STATUSES.has(status) ? status : "failed";
  // posted_at is a submit outcome timestamp: a pre-submit failure is finished
  // but was never posted, so it stays null and only attempted_at records it.
  db.prepare(
    `UPDATE x_posts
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

function markXPostFailed(id, error) {
  return markXPost(id, { status: "failed", error });
}

function getXPost(id) {
  return db.prepare("SELECT * FROM x_posts WHERE id = ?").get(Number(id)) || null;
}

function listXPosts({ accountId = null, limit = 50 } = {}) {
  const safeLimit = clamp(limit, 50, 1, 200);
  if (accountId) {
    return db
      .prepare(
        "SELECT * FROM x_posts WHERE account_id = ? ORDER BY attempted_at DESC, id DESC LIMIT ?",
      )
      .all(String(accountId), safeLimit);
  }
  return db
    .prepare("SELECT * FROM x_posts ORDER BY attempted_at DESC, id DESC LIMIT ?")
    .all(safeLimit);
}

/**
 * @param {string | { accountId: string, query: string }} accountIdOrOptions
 * @param {string} [query]
 */
function createXSearch(accountIdOrOptions, query) {
  const rawAccount =
    accountIdOrOptions && typeof accountIdOrOptions === "object"
      ? accountIdOrOptions.accountId
      : accountIdOrOptions;
  const rawQuery =
    accountIdOrOptions && typeof accountIdOrOptions === "object" ? accountIdOrOptions.query : query;
  const cleanAccount = String(rawAccount || "").trim();
  const cleanQuery = String(rawQuery || "")
    .trim()
    .slice(0, 500);
  if (!cleanAccount || !cleanQuery) throw new Error("Akun dan query pencarian X wajib diisi.");
  const result = db
    .prepare(
      `INSERT INTO x_searches (account_id, query, status)
       VALUES (?, ?, 'running')`,
    )
    .run(cleanAccount, cleanQuery);
  return Number(result.lastInsertRowid);
}

const saveSearchResultsTransaction = db.transaction((searchId, results) => {
  const id = Number(searchId);
  const insert = db.prepare(
    `INSERT OR IGNORE INTO x_search_results
     (search_id, post_url, author, text, matched_keywords, buyer_score)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  let inserted = 0;
  for (const item of Array.isArray(results) ? results : []) {
    const postUrl = String(item?.postUrl || item?.post_url || item?.url || "")
      .trim()
      .slice(0, 1000);
    const author = String(item?.author || "")
      .trim()
      .slice(0, 100);
    const text = String(item?.text || item?.body || "")
      .trim()
      .slice(0, 2000);
    if (!postUrl || !text) continue;
    const rawKeywords = item?.matchedKeywords ?? item?.matched_keywords ?? "";
    const matchedKeywords = (
      Array.isArray(rawKeywords)
        ? rawKeywords
            .map((kw) => String(kw || "").trim())
            .filter(Boolean)
            .join(", ")
        : String(rawKeywords || "").trim()
    ).slice(0, 500);
    const buyerScore = clamp(item?.buyerScore ?? item?.buyer_score ?? 0, 0, 0, 1000);
    const outcome = insert.run(id, postUrl, author, text, matchedKeywords, buyerScore);
    if (outcome.changes) inserted += 1;
  }
  const total = db
    .prepare("SELECT COUNT(*) AS count FROM x_search_results WHERE search_id = ?")
    .get(id).count;
  db.prepare("UPDATE x_searches SET result_count = ? WHERE id = ?").run(total, id);
  return inserted;
});

function saveXSearchResults(searchId, results = []) {
  return saveSearchResultsTransaction.immediate(searchId, results);
}

function finishXSearch(id, options = {}) {
  const opts = typeof options === "string" ? { status: options } : options || {};
  const { status = "completed", resultCount = null, error = null } = opts;
  const safeStatus = SEARCH_STATUSES.has(status) ? status : "failed";
  const numericId = Number(id);
  const resolvedCount =
    resultCount == null
      ? db
          .prepare("SELECT COUNT(*) AS count FROM x_search_results WHERE search_id = ?")
          .get(numericId).count
      : clamp(resultCount, 0, 0, 100000);
  return (
    db
      .prepare(
        `UPDATE x_searches
         SET status = ?, result_count = ?, error = ?, finished_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'running'`,
      )
      .run(safeStatus, resolvedCount, error ? String(error).slice(0, 1000) : null, numericId)
      .changes === 1
  );
}

function listXSearches({ accountId = null, limit = 50 } = {}) {
  const safeLimit = clamp(limit, 50, 1, 200);
  if (accountId) {
    return db
      .prepare("SELECT * FROM x_searches WHERE account_id = ? ORDER BY id DESC LIMIT ?")
      .all(String(accountId), safeLimit);
  }
  return db.prepare("SELECT * FROM x_searches ORDER BY id DESC LIMIT ?").all(safeLimit);
}

function getXSearchResults(searchId, { limit = 100 } = {}) {
  const safeLimit = clamp(limit, 100, 1, 200);
  return db
    .prepare(
      `SELECT * FROM x_search_results
       WHERE search_id = ?
       ORDER BY buyer_score DESC, id ASC LIMIT ?`,
    )
    .all(Number(searchId), safeLimit);
}

function interruptXSearches() {
  return db
    .prepare(
      `UPDATE x_searches
       SET status = 'failed',
           error = 'Proses pencarian X terputus saat aplikasi dimulai ulang',
           finished_at = CURRENT_TIMESTAMP
       WHERE status = 'running'`,
    )
    .run().changes;
}

const reserveReplyTransaction = db.transaction((accountId, postUrl, replyHash, replyText) => {
  const cleanAccount = String(accountId || "").trim();
  const cleanPostUrl = String(postUrl || "").trim();
  const cleanHash = String(replyHash || "").trim();
  if (!cleanAccount || !cleanPostUrl || !cleanHash) return false;

  // Fail-closed: block if this account already has an unverified or submitted reply
  // to this tweet (whether same hash or a different hash) so we never double-reply.
  const activeReply = db
    .prepare(
      `SELECT 1 FROM x_reply_attempts
       WHERE account_id = ? AND post_url = ? AND status IN ('unverified', 'submitted')
       LIMIT 1`,
    )
    .get(cleanAccount, cleanPostUrl);
  if (activeReply) return false;

  const result = db
    .prepare(
      `INSERT INTO x_reply_attempts (account_id, post_url, reply_hash, reply_text, status)
       VALUES (?, ?, ?, ?, 'unverified')
       ON CONFLICT(account_id, post_url, reply_hash) DO UPDATE SET
         reply_text = excluded.reply_text,
         reply_url = NULL,
         status = 'unverified',
         error = NULL,
         created_at = CURRENT_TIMESTAMP
       WHERE x_reply_attempts.status = 'failed'`,
    )
    .run(cleanAccount, cleanPostUrl, cleanHash, String(replyText || "").slice(0, 1000));
  return result.changes === 1;
});

function reserveXReply(accountId, postUrl, replyHash, replyText = "") {
  if (accountId && typeof accountId === "object") {
    return reserveReplyTransaction.immediate(
      accountId.accountId,
      accountId.postUrl,
      accountId.replyHash,
      accountId.replyText || "",
    );
  }
  return reserveReplyTransaction.immediate(accountId, postUrl, replyHash, replyText);
}

function updateXReplyAttempt(accountId, postUrl, replyHash, statusOrOptions, extra = {}) {
  const opts =
    typeof statusOrOptions === "string"
      ? { status: statusOrOptions, ...extra }
      : statusOrOptions || {};
  const { status, replyUrl = null, error = null } = opts;
  if (!REPLY_STATUSES.has(status)) return false;
  return Boolean(
    db
      .prepare(
        `UPDATE x_reply_attempts
         SET status = ?, reply_url = COALESCE(?, reply_url), error = ?
         WHERE account_id = ? AND post_url = ? AND reply_hash = ?
           AND status = 'unverified'`,
      )
      .run(
        status,
        replyUrl ? String(replyUrl).slice(0, 1000) : null,
        error ? String(error).slice(0, 1000) : null,
        String(accountId),
        String(postUrl),
        String(replyHash),
      ).changes,
  );
}

function deleteXReplyAttempt(accountId, postUrl, replyHash) {
  return Boolean(
    db
      .prepare(
        `DELETE FROM x_reply_attempts
         WHERE account_id = ? AND post_url = ? AND reply_hash = ?
           AND status = 'unverified'`,
      )
      .run(String(accountId), String(postUrl), String(replyHash)).changes,
  );
}

function listXReplies({ accountId = null, limit = 50 } = {}) {
  const safeLimit = clamp(limit, 50, 1, 200);
  if (accountId) {
    return db
      .prepare(
        `SELECT * FROM x_reply_attempts
         WHERE account_id = ?
         ORDER BY created_at DESC, rowid DESC LIMIT ?`,
      )
      .all(String(accountId), safeLimit);
  }
  return db
    .prepare("SELECT * FROM x_reply_attempts ORDER BY created_at DESC, rowid DESC LIMIT ?")
    .all(safeLimit);
}

module.exports = {
  POST_STATUSES,
  REPLY_STATUSES,
  SEARCH_STATUSES,
  addXAccount,
  claimXAttempt,
  createXSearch,
  deleteXAccount,
  deleteXReplyAttempt,
  finishXSearch,
  getXAccount,
  getXAccounts: listXAccounts,
  getXPost,
  getXSearchResults,
  interruptXSearches,
  listXAccounts,
  listXPosts,
  listXReplies,
  listXSearches,
  logoutXAccount,
  markXAccountError,
  markXAccountLogin,
  markXPost,
  markXPostFailed,
  recordXAttempt,
  reserveXReply,
  saveXSearchResults,
  toggleXAccount,
  updateXAccount,
  updateXReplyAttempt,
  wasRecentlyPostedX,
};
