const fs = require("fs-extra");
const path = require("node:path");
const { db } = require("./database");
const { rootDir, threadsProfilesDir } = require("./storagePaths");
const { removeProfileAvatar } = require("../../utils/profileAvatar");

const POST_STATUSES = new Set(["posting", "published", "unverified", "failed", "skipped"]);

function parseThreadsAccount(row) {
  if (!row) return null;
  return {
    ...row,
    linked: !!row.linked,
    is_active: !!row.is_active,
  };
}

function nextThreadsAccountId() {
  const ids = db
    .prepare("SELECT id FROM threads_accounts")
    .all()
    .map((row) => row.id);
  if (fs.existsSync(threadsProfilesDir)) {
    ids.push(
      ...fs
        .readdirSync(threadsProfilesDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name),
    );
  }
  const maxNumber = [...new Set(ids)].reduce((max, id) => {
    const match = String(id).match(/^threads_(\d+)$/);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `threads_${maxNumber + 1}`;
}

function getThreadsAccounts() {
  return db
    .prepare("SELECT * FROM threads_accounts ORDER BY id ASC")
    .all()
    .map(parseThreadsAccount);
}

function getThreadsAccount(id) {
  return parseThreadsAccount(
    db.prepare("SELECT * FROM threads_accounts WHERE id = ?").get(String(id)),
  );
}

function addThreadsAccount(name) {
  const id = nextThreadsAccountId();
  const profile = `profiles/threads_accounts/${id}`;
  const safeName =
    String(name || id)
      .trim()
      .slice(0, 100) || id;
  db.prepare(
    `
		INSERT INTO threads_accounts (id, name, profile, linked, is_active)
		VALUES (?, ?, ?, 0, 1)
	`,
  ).run(id, safeName, profile);
  return getThreadsAccount(id);
}

function updateThreadsAccount(id, updateFn) {
  const row = db.prepare("SELECT * FROM threads_accounts WHERE id = ?").get(String(id));
  if (!row) return false;
  const account = parseThreadsAccount(row);
  updateFn(account);
  db.prepare(
    `
		UPDATE threads_accounts
		SET name = ?, profile = ?, username = ?, linked = ?, is_active = ?, last_error = ?
		WHERE id = ?
	`,
  ).run(
    String(account.name || row.name).slice(0, 100),
    account.profile || row.profile,
    account.username || null,
    account.linked ? 1 : 0,
    account.is_active ? 1 : 0,
    account.last_error ? String(account.last_error).slice(0, 1000) : null,
    String(id),
  );
  return true;
}

/** @param {string} id @param {{username?: string, avatarUrl?: string | null}} [details] */
function markThreadsAccountLogin(id, { username, avatarUrl = null } = {}) {
  if (typeof username !== "string" || !/^[a-z0-9._]{1,30}$/i.test(username))
    throw new Error("Username Threads tidak terverifikasi.");
  const cleanAvatar =
    typeof avatarUrl === "string" && avatarUrl.trim() ? avatarUrl.trim().slice(0, 500) : null;
  const result = db
    .prepare(
      `
		UPDATE threads_accounts
		SET linked = 1,
		    username = ?,
		    avatar_url = COALESCE(NULLIF(?, ''), avatar_url),
		    last_login_at = CURRENT_TIMESTAMP,
		    last_error = NULL
		WHERE id = ?
	`,
    )
    .run(username, cleanAvatar, String(id));
  return result.changes === 1;
}

// Called only after the worker has verified the authenticated browser session.
// Adopt the legacy profile in place: preserve its ID, cookies and interaction keys.
function bindThreadsAccountSession(id, username, { adoptLegacy = false, avatarUrl = null } = {}) {
  if (
    typeof id !== "string" ||
    !id ||
    typeof username !== "string" ||
    !/^[a-z0-9._]{1,30}$/i.test(username)
  )
    throw new Error("Identitas sesi Threads tidak valid.");
  const account = getThreadsAccount(id);
  const cleanAvatar =
    typeof avatarUrl === "string" && avatarUrl.trim() ? avatarUrl.trim().slice(0, 500) : null;
  if (!account) {
    if (id !== "threads" || !adoptLegacy) throw new Error("Akun Threads tidak ditemukan.");
    db.prepare(
      "INSERT INTO threads_accounts (id,name,profile,username,avatar_url,linked,is_active,last_login_at) VALUES ('threads','Threads (profil lama)','profiles/threads',?,?,1,1,CURRENT_TIMESTAMP)",
    ).run(username, cleanAvatar);
  } else {
    if (!account.is_active || !account.linked)
      throw new Error("Akun Threads tidak aktif atau belum login.");
    if (account.username && account.username.toLowerCase() !== username.toLowerCase())
      throw new Error("Identitas browser berbeda dari akun tersimpan. Login ulang secara manual.");
    markThreadsAccountLogin(id, { username, avatarUrl: cleanAvatar });
  }
  return getThreadsAccount(id);
}

function toggleThreadsAccount(id, isActive) {
  const result = db
    .prepare("UPDATE threads_accounts SET is_active = ? WHERE id = ?")
    .run(isActive ? 1 : 0, String(id));
  if (result.changes === 0) return null;
  return getThreadsAccount(id);
}

async function logoutThreadsAccount(id) {
  const row = db
    .prepare("SELECT profile, avatar_url FROM threads_accounts WHERE id = ?")
    .get(String(id));
  if (!row) return null;
  if (row.profile) {
    const profilePath = path.resolve(rootDir, row.profile);
    const profilesRoot = path.resolve(rootDir, "profiles");
    if (
      profilePath.startsWith(`${profilesRoot}${path.sep}`) &&
      (await fs.pathExists(profilePath))
    ) {
      await fs.remove(profilePath);
    }
  }
  if (row.avatar_url) removeProfileAvatar(row.avatar_url);
  db.prepare(
    `UPDATE threads_accounts
     SET linked = 0, username = NULL, avatar_url = NULL, last_error = NULL
     WHERE id = ?`,
  ).run(String(id));
  return getThreadsAccount(id);
}

function markThreadsAccountError(id, error) {
  db.prepare(
    `
		UPDATE threads_accounts
		SET last_error = ?
		WHERE id = ?
	`,
  ).run(String(error || "Login gagal").slice(0, 1000), String(id));
  return true;
}

async function deleteThreadsAccount(id) {
  const row = db
    .prepare("SELECT profile, avatar_url FROM threads_accounts WHERE id = ?")
    .get(String(id));
  if (row?.profile) {
    const profilePath = path.resolve(rootDir, row.profile);
    const profilesRoot = path.resolve(rootDir, "profiles");
    if (
      profilePath.startsWith(`${profilesRoot}${path.sep}`) &&
      (await fs.pathExists(profilePath))
    ) {
      await fs.remove(profilePath);
    }
  }
  if (row?.avatar_url) removeProfileAvatar(row.avatar_url);
  db.prepare("DELETE FROM threads_accounts WHERE id = ?").run(String(id));
  return true;
}

function clampLimit(value, fallback = 50) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.trunc(number), 1), 200);
}

function recordThreadsAttempt({ accountId, listingId = null, text, imagePath = null }) {
  const result = db
    .prepare(
      `
		INSERT INTO threads_posts (account_id, listing_id, text, image_path, status)
		VALUES (?, ?, ?, ?, 'posting')
	`,
    )
    .run(
      String(accountId),
      listingId == null ? null : Number(listingId),
      String(text || "").slice(0, 2000),
      imagePath ? String(imagePath).slice(0, 1000) : null,
    );
  return Number(result.lastInsertRowid);
}

function markThreadsPost(id, { status = "published", postUrl = null, error = null } = {}) {
  const safeStatus = POST_STATUSES.has(status) ? status : "failed";
  db.prepare(
    `
		UPDATE threads_posts
		SET status = ?, post_url = ?, error = ?, posted_at = CURRENT_TIMESTAMP
		WHERE id = ?
	`,
  ).run(
    safeStatus,
    postUrl ? String(postUrl).slice(0, 1000) : null,
    error ? String(error).slice(0, 1000) : null,
    Number(id),
  );
  return true;
}

function resolveThreadsPost(id, { status, postUrl = null }) {
  if (!["published", "failed"].includes(status)) return false;
  const result = db
    .prepare(
      `
    UPDATE threads_posts SET status = ?, post_url = ?, error = ?, posted_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'unverified'
  `,
    )
    .run(
      status,
      postUrl,
      status === "failed" ? "Dinyatakan tidak terbit setelah pemeriksaan manual" : null,
      Number(id),
    );
  if (result.changes === 1) {
    db.prepare(
      `UPDATE threads_schedules SET status = ?, error = NULL, updated_at = CURRENT_TIMESTAMP WHERE attempt_id = ? AND status = 'unverified'`,
    ).run(status, Number(id));
  }
  return result.changes === 1;
}

function markThreadsPostFailed(id, error) {
  return markThreadsPost(id, { status: "failed", error });
}

function wasRecentlyPosted(accountId, listingId, days = 7) {
  if (listingId == null) return false;
  const safeDays = Math.max(1, Math.min(90, Number(days) || 7));
  const row = db
    .prepare(
      `
		SELECT 1 AS found
		FROM threads_posts
		WHERE account_id = ?
			AND listing_id = ?
			AND (status IN ('unverified', 'posting')
			  OR (status = 'published' AND COALESCE(posted_at, attempted_at) >= datetime('now', ?)))
		LIMIT 1
	`,
    )
    .get(String(accountId), Number(listingId), `-${safeDays} days`);
  return Boolean(row);
}

// The check and insert must share an immediate transaction across processes.
const claimThreadsAttemptTransaction = db.transaction((attempt, force) => {
  if (attempt.scheduleId) {
    const schedule = db
      .prepare(
        `SELECT 1 FROM threads_schedules WHERE id = ? AND status = 'running' AND attempt_id IS NULL AND account_id = ? AND listing_id = ?`,
      )
      .get(attempt.scheduleId, String(attempt.accountId), Number(attempt.listingId));
    if (!schedule) throw new Error("Jadwal Threads tidak aktif atau tidak cocok dengan percobaan.");
  }
  const unresolved =
    attempt.listingId != null &&
    db
      .prepare(
        `
    SELECT 1 FROM threads_posts WHERE account_id = ? AND listing_id = ?
      AND status IN ('posting', 'unverified') LIMIT 1
  `,
      )
      .get(String(attempt.accountId), Number(attempt.listingId));
  if (unresolved || (!force && wasRecentlyPosted(attempt.accountId, attempt.listingId)))
    return null;
  const id = recordThreadsAttempt(attempt);
  if (attempt.scheduleId)
    db.prepare(`UPDATE threads_schedules SET attempt_id = ? WHERE id = ?`).run(
      id,
      attempt.scheduleId,
    );
  return id;
});

function claimThreadsAttempt(attempt, { force = false } = {}) {
  return claimThreadsAttemptTransaction.immediate(attempt, force);
}

function getThreadsPost(id) {
  return db.prepare("SELECT * FROM threads_posts WHERE id = ?").get(Number(id)) || null;
}

const saveRepliesTransaction = db.transaction((postId, replies, status, message) => {
  const save =
    db.prepare(`INSERT INTO threads_replies (post_id, reply_url, author, body, published_at)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT(post_id, reply_url) DO UPDATE SET
    handled = CASE WHEN threads_replies.body <> excluded.body THEN 0 ELSE threads_replies.handled END,
    body = excluded.body, author = excluded.author, published_at = excluded.published_at,
    last_seen = CURRENT_TIMESTAMP`);
  for (const reply of replies)
    save.run(postId, reply.url, reply.author, reply.body, reply.publishedAt || null);
  db.prepare(
    `INSERT INTO threads_reply_scans (post_id, status, message, checked_at) VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(post_id) DO UPDATE SET status=excluded.status, message=excluded.message, checked_at=CURRENT_TIMESTAMP`,
  ).run(postId, status, message || null);
});

function saveThreadsReplies(postId, replies, status, message = null) {
  return saveRepliesTransaction.immediate(Number(postId), replies, status, message);
}

function getThreadsReplies(postId) {
  return {
    scan:
      db.prepare("SELECT * FROM threads_reply_scans WHERE post_id = ?").get(Number(postId)) || null,
    replies: db
      .prepare(
        "SELECT * FROM threads_replies WHERE post_id = ? ORDER BY COALESCE(published_at, first_seen) DESC LIMIT 100",
      )
      .all(Number(postId)),
  };
}

function setThreadsReplyHandled(id, handled) {
  return (
    db
      .prepare("UPDATE threads_replies SET handled = ? WHERE id = ?")
      .run(handled ? 1 : 0, Number(id)).changes === 1
  );
}

function listThreadsPosts({ accountId = null, limit = 50 } = {}) {
  const safeLimit = clampLimit(limit);
  if (accountId) {
    return db
      .prepare(
        `
			SELECT * FROM threads_posts
			WHERE account_id = ?
			ORDER BY id DESC LIMIT ?
		`,
      )
      .all(String(accountId), safeLimit);
  }
  return db.prepare("SELECT * FROM threads_posts ORDER BY id DESC LIMIT ?").all(safeLimit);
}

module.exports = {
  POST_STATUSES,
  addThreadsAccount,
  bindThreadsAccountSession,
  claimThreadsAttempt,
  deleteThreadsAccount,
  getThreadsAccount,
  getThreadsAccounts,
  getThreadsPost,
  getThreadsReplies,
  listThreadsPosts,
  logoutThreadsAccount,
  markThreadsAccountError,
  markThreadsAccountLogin,
  markThreadsPost,
  markThreadsPostFailed,
  recordThreadsAttempt,
  resolveThreadsPost,
  saveThreadsReplies,
  setThreadsReplyHandled,
  toggleThreadsAccount,
  updateThreadsAccount,
  wasRecentlyPosted,
};
