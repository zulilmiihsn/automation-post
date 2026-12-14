const { db } = require("./database");
const { normalizeThreadsDmThreadUrl } = require("../../services/threadsDm");

function clamp(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.trunc(number), min), max);
}

function reserveThreadsDm(accountId, threadUrl, incomingHash) {
  if (!accountId || !threadUrl || !incomingHash) return false;
  return Boolean(
    db
      .prepare(
        `INSERT OR IGNORE INTO threads_dm_attempts (account_id, thread_url, incoming_hash)
         SELECT ?, ?, ? WHERE NOT EXISTS (
           SELECT 1 FROM threads_dm_attempts
           WHERE account_id = ? AND thread_url = ? AND incoming_hash = ?
             AND status IN ('unverified', 'submitted')
         )`,
      )
      .run(accountId, threadUrl, incomingHash, accountId, threadUrl, incomingHash).changes,
  );
}

function updateThreadsDmAttempt(accountId, threadUrl, incomingHash, status) {
  if (!["unverified", "submitted"].includes(status)) return false;
  return Boolean(
    db
      .prepare(
        `UPDATE threads_dm_attempts SET status = ?
         WHERE account_id = ? AND thread_url = ? AND incoming_hash = ?
           AND status = 'unverified'`,
      )
      .run(status, accountId, threadUrl, incomingHash).changes,
  );
}

function upsertThreadsDmThread({
  accountId,
  username,
  href = "",
  lastMessage = "",
  source = "inbox",
}) {
  const account = String(accountId);
  const url = normalizeThreadsDmThreadUrl(href);
  const identity = url?.match(/^https:\/\/www\.threads\.com\/messages\/t\/([A-Za-z0-9_-]+)$/);
  if (!identity || typeof username !== "string" || !username.trim())
    throw new Error("Identitas thread DM Threads tidak valid.");
  const message = String(lastMessage || "").slice(0, 500);
  const cleanUsername = username.trim().slice(0, 100);
  const cleanSource = source === "requests" ? "requests" : "inbox";
  return db
    .transaction(() => {
      const matches = db
        .prepare("SELECT key FROM threads_dm_threads WHERE account_id = ? AND href = ? LIMIT 2")
        .all(account, url);
      if (matches.length > 1) throw new Error("URL DM Threads terhubung ke beberapa riwayat.");
      const [existing] = matches;
      if (existing) {
        if (message)
          db.prepare(
            `UPDATE threads_dm_threads
             SET last_message = ?, username = ?, source = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?`,
          ).run(message, cleanUsername, cleanSource, existing.key);
        else
          db.prepare(
            `UPDATE threads_dm_threads
             SET username = ?, source = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?`,
          ).run(cleanUsername, cleanSource, existing.key);
        return existing.key;
      }
      const key = JSON.stringify([account, identity[1]]);
      db.prepare(
        `INSERT INTO threads_dm_threads (key, account_id, username, href, last_message, source, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      ).run(key, account, cleanUsername, url, message, cleanSource);
      return key;
    })
    .immediate();
}

function getThreadsDmThreadByUsername(accountId, username) {
  if (!accountId || typeof username !== "string") return null;
  const clean = username.trim().replace(/^@+/, "").trim().toLowerCase();
  if (!clean) return null;
  const row = db
    .prepare(
      `SELECT * FROM threads_dm_threads
       WHERE account_id = ? AND lower(ltrim(trim(username), '@')) = ?
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get(String(accountId), clean);
  return row || null;
}

function listThreadsDmThreads({ accountId = null, limit = 50 } = {}) {
  const safeLimit = clamp(limit, 50, 1, 200);
  if (accountId) {
    return db
      .prepare(
        "SELECT * FROM threads_dm_threads WHERE account_id = ? ORDER BY updated_at DESC LIMIT ?",
      )
      .all(String(accountId), safeLimit);
  }
  return db
    .prepare("SELECT * FROM threads_dm_threads ORDER BY updated_at DESC LIMIT ?")
    .all(safeLimit);
}

function addThreadsDmMessage(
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
      .prepare("SELECT id FROM threads_dm_messages WHERE thread_key = ? AND message_id = ?")
      .get(key, id);
    if (existing) return null;
    const provisional = db
      .prepare(
        `SELECT id FROM threads_dm_messages
         WHERE thread_key = ? AND sender = ? AND text = ? AND message_id IS NULL
         ORDER BY id ASC LIMIT 1`,
      )
      .get(key, sender, cleanText);
    if (provisional) {
      db.prepare(
        "UPDATE threads_dm_messages SET message_id = ?, direction_verified = ? WHERE id = ?",
      ).run(id, directionVerified ? 1 : 0, provisional.id);
      messageRowId = provisional.id;
    }
  }
  if (!messageRowId) {
    const result = db
      .prepare(
        `INSERT INTO threads_dm_messages
         (thread_key, sender, text, message_id, direction_verified, sent_at)
         SELECT ?, ?, ?, ?, ?, ?
         WHERE ? IS NULL OR NOT EXISTS (
           SELECT 1 FROM threads_dm_messages WHERE thread_key = ? AND message_id = ?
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
    `UPDATE threads_dm_threads
     SET last_message = ?, last_direction = ?, last_verified = ?,
       last_activity_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
     WHERE key = ?`,
  ).run(String(text).slice(0, 500), lastDirection, directionVerified ? 1 : 0, key);
  return Number(messageRowId);
}

function getThreadsDmMessages(key, limit = 50) {
  return db
    .prepare("SELECT * FROM threads_dm_messages WHERE thread_key = ? ORDER BY id DESC LIMIT ?")
    .all(key, clamp(limit, 50, 1, 200))
    .map((row) => ({ ...row, direction_verified: !!row.direction_verified }))
    .reverse();
}

function getThreadsDmFollowupCandidates({ maxFollowups = 2, days = 2, limit = 3 } = {}) {
  return db
    .prepare(
      `SELECT * FROM threads_dm_threads
       WHERE status = 'open'
         AND last_direction = 'out'
         AND last_verified = 1
         AND followup_count < ?
         AND (CASE
           WHEN followup_at IS NOT NULL AND last_activity_at IS NOT NULL
             THEN MAX(followup_at, last_activity_at)
           WHEN followup_at IS NOT NULL THEN followup_at
           WHEN last_activity_at IS NOT NULL THEN last_activity_at
           ELSE updated_at
         END) <= datetime('now', ?)
       ORDER BY updated_at ASC LIMIT ?`,
    )
    .all(clamp(maxFollowups, 2, 1, 10), `-${clamp(days, 2, 1, 30)} days`, clamp(limit, 3, 1, 20));
}

function bumpThreadsDmFollowup(key) {
  db.prepare(
    `UPDATE threads_dm_threads
     SET followup_count = followup_count + 1, followup_at = CURRENT_TIMESTAMP
     WHERE key = ?`,
  ).run(key);
  return true;
}

module.exports = {
  addThreadsDmMessage,
  bumpThreadsDmFollowup,
  getThreadsDmFollowupCandidates,
  getThreadsDmMessages,
  getThreadsDmThreadByUsername,
  listThreadsDmThreads,
  reserveThreadsDm,
  updateThreadsDmAttempt,
  upsertThreadsDmThread,
};
