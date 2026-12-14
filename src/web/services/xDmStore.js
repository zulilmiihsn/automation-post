const { db } = require("./database");

const RESERVED_DM_SEGMENTS = new Set(["compose", "requests", "settings", "new"]);

function clamp(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.trunc(number), min), max);
}

function normalizeXDmThreadUrl(value) {
  try {
    const url = new URL(String(value || ""), "https://x.com");
    if (!/^(?:www\.|mobile\.)?(?:x\.com|twitter\.com)$/i.test(url.hostname)) return null;
    const match = url.pathname.match(/^\/messages\/([A-Za-z0-9_-]{3,80})\/?$/);
    if (!match) return null;
    if (RESERVED_DM_SEGMENTS.has(match[1].toLowerCase())) return null;
    return `https://x.com/messages/${match[1]}`;
  } catch (_error) {
    return null;
  }
}

function reserveXDm(accountId, threadUrl, incomingHash) {
  if (!accountId || !threadUrl || !incomingHash) return false;
  return Boolean(
    db
      .prepare(
        `INSERT OR IGNORE INTO x_dm_attempts (account_id, thread_url, incoming_hash)
         SELECT ?, ?, ? WHERE NOT EXISTS (
           SELECT 1 FROM x_dm_attempts
           WHERE account_id = ? AND thread_url = ? AND incoming_hash = ?
             AND status IN ('unverified', 'submitted')
         )`,
      )
      .run(accountId, threadUrl, incomingHash, accountId, threadUrl, incomingHash).changes,
  );
}

function updateXDmAttempt(accountId, threadUrl, incomingHash, status) {
  if (!["unverified", "submitted"].includes(status)) return false;
  return Boolean(
    db
      .prepare(
        `UPDATE x_dm_attempts SET status = ?
         WHERE account_id = ? AND thread_url = ? AND incoming_hash = ?
           AND status = 'unverified'`,
      )
      .run(status, accountId, threadUrl, incomingHash).changes,
  );
}

function hasXDmAttempt(accountId, incomingHash) {
  if (!accountId || !incomingHash) return false;
  return Boolean(
    db
      .prepare(
        `SELECT 1 FROM x_dm_attempts
         WHERE account_id = ? AND incoming_hash = ?
           AND status IN ('unverified', 'submitted')
         LIMIT 1`,
      )
      .get(String(accountId), incomingHash),
  );
}

function deleteXDmAttempt(accountId, threadUrl, incomingHash) {
  return Boolean(
    db
      .prepare(
        `DELETE FROM x_dm_attempts
         WHERE account_id = ? AND thread_url = ? AND incoming_hash = ?
           AND status = 'unverified'`,
      )
      .run(accountId, threadUrl, incomingHash).changes,
  );
}

function upsertXDmThread({
  accountId,
  username,
  href = "",
  lastMessage = "",
  source = "inbox",
  overwriteUsername = false,
}) {
  const account = String(accountId);
  const url = normalizeXDmThreadUrl(href);
  const identity = url?.match(/^https:\/\/x\.com\/messages\/([A-Za-z0-9_-]{3,80})$/);
  if (!identity) throw new Error("Identitas thread DM X tidak valid.");
  const message = String(lastMessage || "").slice(0, 500);
  const cleanUsername = typeof username === "string" ? username.trim().slice(0, 100) : "";
  const handle = cleanUsername.replace(/^@+/, "").trim();
  const isValidHandle = /^[a-z0-9_]{1,15}$/i.test(handle);
  const canOverwriteUsername = overwriteUsername === true && isValidHandle;
  const cleanSource = source === "requests" ? "requests" : "inbox";
  return db
    .transaction(() => {
      const matches = db
        .prepare("SELECT key FROM x_dm_threads WHERE account_id = ? AND href = ? LIMIT 2")
        .all(account, url);
      if (matches.length > 1) throw new Error("URL DM X terhubung ke beberapa riwayat.");
      const [existing] = matches;
      if (existing) {
        if (canOverwriteUsername) {
          if (message)
            db.prepare(
              `UPDATE x_dm_threads
               SET last_message = ?, username = ?, source = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?`,
            ).run(message, cleanUsername, cleanSource, existing.key);
          else
            db.prepare(
              `UPDATE x_dm_threads
               SET username = ?, source = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?`,
            ).run(cleanUsername, cleanSource, existing.key);
        } else if (message)
          db.prepare(
            `UPDATE x_dm_threads
             SET last_message = ?, source = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?`,
          ).run(message, cleanSource, existing.key);
        else
          db.prepare(
            `UPDATE x_dm_threads
             SET source = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?`,
          ).run(cleanSource, existing.key);
        return existing.key;
      }
      if (!cleanUsername) throw new Error("Identitas thread DM X tidak valid.");
      const key = JSON.stringify([account, identity[1]]);
      db.prepare(
        `INSERT INTO x_dm_threads (key, account_id, username, href, last_message, source, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      ).run(key, account, cleanUsername, url, message, cleanSource);
      return key;
    })
    .immediate();
}

/**
 * @param {string} accountId
 * @param {string} username
 * @returns {{ thread: object|null, ambiguous: boolean }} thread is the single
 *   matching row or null; ambiguous is true when more than one row matches.
 */
function getXDmThreadByUsername(accountId, username) {
  if (!accountId || typeof username !== "string") return { thread: null, ambiguous: false };
  const clean = username.trim().replace(/^@+/, "").trim().toLowerCase();
  if (!clean) return { thread: null, ambiguous: false };
  const rows = db
    .prepare(
      `SELECT * FROM x_dm_threads
       WHERE account_id = ? AND lower(ltrim(trim(username), '@')) = ?
       ORDER BY updated_at DESC LIMIT 2`,
    )
    .all(String(accountId), clean);
  if (rows.length > 1) return { thread: null, ambiguous: true };
  return { thread: rows[0] || null, ambiguous: false };
}

function listXDmThreads({ accountId = null, limit = 50 } = {}) {
  const safeLimit = clamp(limit, 50, 1, 200);
  if (accountId) {
    return db
      .prepare("SELECT * FROM x_dm_threads WHERE account_id = ? ORDER BY updated_at DESC LIMIT ?")
      .all(String(accountId), safeLimit);
  }
  return db.prepare("SELECT * FROM x_dm_threads ORDER BY updated_at DESC LIMIT ?").all(safeLimit);
}

function addXDmMessage(
  key,
  sender,
  text,
  { messageId = null, directionVerified = false, sentAt = null } = {},
) {
  if (!text || !String(text).trim()) return null;
  const id = messageId ? String(messageId).slice(0, 200) : null;
  const cleanText = String(text).slice(0, 2000);
  const lastDirection =
    sender === "bot" || sender === "out"
      ? "out"
      : sender === "human" || sender === "in"
        ? "in"
        : sender;
  let messageRowId = null;
  if (id) {
    const existing = db
      .prepare("SELECT id FROM x_dm_messages WHERE thread_key = ? AND message_id = ?")
      .get(key, id);
    if (existing) return null;
    const provisional = db
      .prepare(
        `SELECT id FROM x_dm_messages
         WHERE thread_key = ? AND sender = ? AND text = ? AND message_id IS NULL
         ORDER BY id ASC LIMIT 1`,
      )
      .get(key, sender, cleanText);
    if (provisional) {
      db.prepare(
        "UPDATE x_dm_messages SET message_id = ?, direction_verified = ? WHERE id = ?",
      ).run(id, directionVerified ? 1 : 0, provisional.id);
      messageRowId = provisional.id;
    }
  }
  if (!messageRowId) {
    const result = db
      .prepare(
        `INSERT INTO x_dm_messages
         (thread_key, sender, text, message_id, direction_verified, sent_at)
         SELECT ?, ?, ?, ?, ?, ?
         WHERE ? IS NULL OR NOT EXISTS (
           SELECT 1 FROM x_dm_messages WHERE thread_key = ? AND message_id = ?
         )`,
      )
      .run(
        key,
        sender,
        cleanText,
        id,
        directionVerified ? 1 : 0,
        sentAt ? String(sentAt).slice(0, 60) : null,
        id,
        key,
        id,
      );
    if (!result.changes) return null;
    messageRowId = Number(result.lastInsertRowid);
  }
  db.prepare(
    `UPDATE x_dm_threads
     SET last_message = ?, last_direction = ?, last_verified = ?,
       last_activity_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE key = ?`,
  ).run(String(text).slice(0, 500), lastDirection, directionVerified ? 1 : 0, key);
  return Number(messageRowId);
}

/**
 * @param {string} key
 * @param {number | { limit?: number }} [limitOrOptions]
 */
function getXDmMessages(key, limitOrOptions = 50) {
  const rawLimit =
    limitOrOptions && typeof limitOrOptions === "object" ? limitOrOptions.limit : limitOrOptions;
  return db
    .prepare("SELECT * FROM x_dm_messages WHERE thread_key = ? ORDER BY id DESC LIMIT ?")
    .all(key, clamp(rawLimit, 50, 1, 200))
    .map((row) => ({ ...row, direction_verified: !!row.direction_verified }))
    .reverse();
}

function getXDmFollowupCandidates({
  maxFollowups = 2,
  days = 2,
  limit = 3,
  accountId = null,
} = {}) {
  const safeMax = clamp(maxFollowups, 2, 1, 10);
  const safeDays = `-${clamp(days, 2, 1, 30)} days`;
  const safeLimit = clamp(limit, 3, 1, 25);
  if (accountId) {
    return db
      .prepare(
        `SELECT * FROM x_dm_threads
         WHERE status = 'open'
           AND account_id = ?
           AND last_direction = 'out'
           AND last_verified = 1
           AND followup_count < ?
           AND (followup_skip_at IS NULL OR followup_skip_at <= datetime('now', '-1 day'))
           AND (CASE
             WHEN followup_at IS NOT NULL AND last_activity_at IS NOT NULL
               THEN MAX(followup_at, last_activity_at)
             WHEN followup_at IS NOT NULL THEN followup_at
             WHEN last_activity_at IS NOT NULL THEN last_activity_at
             ELSE updated_at
           END) <= datetime('now', ?)
         ORDER BY updated_at ASC LIMIT ?`,
      )
      .all(String(accountId), safeMax, safeDays, safeLimit);
  }
  return db
    .prepare(
      `SELECT * FROM x_dm_threads
       WHERE status = 'open'
         AND last_direction = 'out'
         AND last_verified = 1
         AND followup_count < ?
         AND (followup_skip_at IS NULL OR followup_skip_at <= datetime('now', '-1 day'))
         AND (CASE
           WHEN followup_at IS NOT NULL AND last_activity_at IS NOT NULL
             THEN MAX(followup_at, last_activity_at)
           WHEN followup_at IS NOT NULL THEN followup_at
           WHEN last_activity_at IS NOT NULL THEN last_activity_at
           ELSE updated_at
         END) <= datetime('now', ?)
       ORDER BY updated_at ASC LIMIT ?`,
    )
    .all(safeMax, safeDays, safeLimit);
}

function bumpXDmFollowup(key) {
  db.prepare(
    `UPDATE x_dm_threads
     SET followup_count = followup_count + 1, followup_at = CURRENT_TIMESTAMP
     WHERE key = ?`,
  ).run(key);
  return true;
}

function touchXDmFollowupSkip(key) {
  return Boolean(
    db
      .prepare(
        `UPDATE x_dm_threads
         SET followup_skip_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
         WHERE key = ?`,
      )
      .run(key).changes,
  );
}

module.exports = {
  addXDmMessage,
  bumpXDmFollowup,
  deleteXDmAttempt,
  getXDmFollowupCandidates,
  getXDmMessages,
  getXDmThreadByUsername,
  hasXDmAttempt,
  listXDmThreads,
  normalizeXDmThreadUrl,
  reserveXDm,
  touchXDmFollowupSkip,
  updateXDmAttempt,
  upsertXDmThread,
};
