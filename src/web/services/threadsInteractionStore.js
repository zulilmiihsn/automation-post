const { db } = require("./database");
const { normalizeThreadsPostUrl } = require("../../services/threadsReplies");

// An ambiguous submission blocks another attempt until a human resolves it.
const createReservedInteraction = db.transaction(
  ({ accountId, postUrl, action, comment = "", username = null }) => {
    const url = normalizeThreadsPostUrl(postUrl);
    if (
      typeof accountId !== "string" ||
      !accountId ||
      !url ||
      !["like", "comment", "repost"].includes(action) ||
      typeof comment !== "string" ||
      (action === "comment" ? !comment.trim() || comment.length > 500 : comment !== "")
    )
      throw new Error("Interaksi tidak valid.");
    if (
      username !== null &&
      (typeof username !== "string" || !/^[a-z0-9._]{1,30}$/i.test(username))
    )
      throw new Error("Identitas interaksi tidak valid.");
    // Completed actions also remain deduplicated. Never send the same reply again on a later run.
    if (
      db
        .prepare(
          "SELECT 1 FROM threads_interactions WHERE account_id=? AND post_url=? AND action=? AND status='verified'",
        )
        .get(accountId, url, action)
    )
      return null;
    try {
      return Number(
        db
          .prepare(
            "INSERT INTO threads_interactions(account_id,post_url,action,comment_text,account_username,status) VALUES(?,?,?,?,?,'queued')",
          )
          .run(accountId, url, action, comment, username).lastInsertRowid,
      );
    } catch (error) {
      if (error.code === "SQLITE_CONSTRAINT_UNIQUE") return null;
      throw error;
    }
  },
);
function createInteraction(input) {
  return createReservedInteraction.immediate(input);
}
function getInteraction(id) {
  const row = db.prepare("SELECT * FROM threads_interactions WHERE id=?").get(id);
  if (!row) return null;
  // Older agent attempts have their immutable identity on the associated run.
  // Never infer a historical sender from the account's CURRENT login.
  const identities = row.account_username
    ? [row.account_username]
    : db
        .prepare(
          "SELECT DISTINCT lower(r.account_username) AS username FROM threads_agent_steps s JOIN threads_searches r ON r.id=s.search_id WHERE s.interaction_id=? AND r.account_id=? AND s.target=? AND s.action=CASE ? WHEN 'comment' THEN 'reply' ELSE ? END AND r.account_username IS NOT NULL",
        )
        .all(row.id, row.account_id, row.post_url, row.action, row.action)
        .map((item) => item.username);
  const expected =
    identities.length === 1 && /^[a-z0-9._]{1,30}$/i.test(identities[0]) ? identities[0] : null;
  return { ...row, expected_username: expected };
}
function saveReplyBaseline(id, urls) {
  if (!Array.isArray(urls) || urls.length > 100) throw new Error("Baseline balasan tidak valid.");
  const normalized = urls.map(normalizeThreadsPostUrl);
  if (normalized.some((url) => !url)) throw new Error("Baseline balasan tidak valid.");
  return (
    db
      .prepare(
        "UPDATE threads_interactions SET reply_baseline=? WHERE id=? AND action='comment' AND status='running'",
      )
      .run(JSON.stringify([...new Set(normalized)]), id).changes === 1
  );
}
function getReplyBaseline(row) {
  try {
    const urls = JSON.parse(row.reply_baseline);
    return Array.isArray(urls) &&
      urls.length <= 100 &&
      urls.every((url) => normalizeThreadsPostUrl(url) === url)
      ? urls
      : null;
  } catch {
    return null;
  }
}
function claimInteraction(id) {
  return (
    db
      .prepare("UPDATE threads_interactions SET status='running' WHERE id=? AND status='queued'")
      .run(id).changes === 1
  );
}
function markInteractionSubmitted(id) {
  return (
    db
      .prepare(
        "UPDATE threads_interactions SET status='unverified',submitted_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND status='running'",
      )
      .run(id).changes === 1
  );
}
function finishInteraction(id, status, error = null, replyUrl = null) {
  const canonical = replyUrl === null ? null : normalizeThreadsPostUrl(replyUrl);
  if (replyUrl !== null && (!canonical || status !== "verified"))
    throw new Error("URL bukti balasan tidak valid.");
  if (!["verified", "failed"].includes(status)) throw new Error("Status tidak valid.");
  const allowed = status === "verified" ? "'unverified'" : "'queued','running'";
  return (
    db
      .prepare(
        `UPDATE threads_interactions SET status=?,error=?,reply_url=COALESCE(?,reply_url),finished_at=CURRENT_TIMESTAMP WHERE id=? AND status IN (${allowed}) AND (? IS NULL OR (action='comment' AND post_url<>?))`,
      )
      .run(status, error ? String(error).slice(0, 500) : null, canonical, id, canonical, canonical)
      .changes === 1
  );
}
function recordInteractionUnverified(id, reason) {
  return (
    db
      .prepare("UPDATE threads_interactions SET error=? WHERE id=? AND status='unverified'")
      .run(String(reason || "Bukti publikasi tidak ditemukan.").slice(0, 500), id).changes === 1
  );
}
function interruptInteractions() {
  db.prepare(
    "UPDATE threads_interactions SET check_status='failed',check_message='Pemeriksaan terputus saat aplikasi dimulai ulang.',checked_at=CURRENT_TIMESTAMP WHERE check_status IN ('queued','running')",
  ).run();
  db.prepare(
    "UPDATE threads_interactions SET status='failed',error='Proses terputus sebelum submit',finished_at=CURRENT_TIMESTAMP WHERE status IN ('queued','running')",
  ).run();
  db.prepare(
    "UPDATE threads_interactions SET error='Proses terputus setelah submit; verifikasi manual diperlukan' WHERE status='unverified' AND error IS NULL",
  ).run();
}
const STATUSES = ["queued", "running", "unverified", "verified", "failed"];
function recheckBlockedReason(row) {
  if (row.status !== "unverified") return "Hanya hasil belum pasti yang perlu diperiksa ulang.";
  if (["queued", "running"].includes(row.check_status)) return "Pemeriksaan masih berjalan.";
  if (!row.expected_username) return "Identitas saat pengiriman tidak tersimpan; periksa manual.";
  if (
    row.action === "comment" &&
    (!Number.isFinite(Date.parse(row.submitted_at)) || getReplyBaseline(row) === null)
  )
    return "Waktu atau baseline pengiriman lama tidak lengkap; periksa manual.";
  const account = db
    .prepare("SELECT username,linked,is_active FROM threads_accounts WHERE id=?")
    .get(row.account_id);
  if (
    !account?.linked ||
    !account.is_active ||
    account.username?.toLowerCase() !== row.expected_username.toLowerCase()
  )
    return "Akun tidak aktif, belum login, atau identitas berbeda dari pengiriman.";
  return null;
}
function listInteractions({ accountId = null, status = null, beforeId = null, limit = 20 } = {}) {
  if (
    (accountId !== null &&
      (typeof accountId !== "string" || !accountId || accountId.length > 100)) ||
    (status !== null && !STATUSES.includes(status)) ||
    (beforeId !== null && (!Number.isSafeInteger(beforeId) || beforeId <= 0))
  )
    throw new Error("Filter riwayat tidak valid.");
  const size = require("../../utils/queryBounds").clampQueryLimit(limit, 20, 50);
  const where = [];
  const params = [];
  if (accountId !== null) {
    where.push("account_id=?");
    params.push(accountId);
  }
  if (status !== null) {
    where.push("status=?");
    params.push(status);
  }
  if (beforeId !== null) {
    where.push("id<?");
    params.push(beforeId);
  }
  const rows = db
    .prepare(
      `SELECT id FROM threads_interactions ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`,
    )
    .all(...params, size + 1);
  const items = rows.slice(0, size).map(({ id }) => {
    const row = getInteraction(id);
    const account = db.prepare("SELECT name FROM threads_accounts WHERE id=?").get(row.account_id);
    const reason = recheckBlockedReason(row);
    // The baseline is evidence, not display data. Do not send it to the dashboard.
    const { reply_baseline: _baseline, ...display } = row;
    return {
      ...display,
      account_name: account?.name || row.account_id,
      can_recheck: reason === null,
      recheck_blocked_reason: reason,
    };
  });
  const counts = Object.fromEntries(STATUSES.map((value) => [value, 0]));
  for (const row of db
    .prepare(
      `SELECT status,count(*) AS total FROM threads_interactions ${accountId !== null ? "WHERE account_id=?" : ""} GROUP BY status`,
    )
    .all(...(accountId !== null ? [accountId] : [])))
    counts[row.status] = row.total;
  return { items, counts, nextBeforeId: rows.length > size ? items[items.length - 1].id : null };
}
const reserveCheckTransaction = db.transaction((id, accountId) => {
  const row = getInteraction(id);
  if (!row || row.account_id !== accountId || recheckBlockedReason(row) !== null) return null;
  db.prepare(
    "UPDATE threads_interactions SET check_status='queued',check_attempt=check_attempt+1,check_message=NULL WHERE id=?",
  ).run(id);
  return row.check_attempt + 1;
});
function reserveInteractionCheck(id, accountId) {
  return reserveCheckTransaction.immediate(id, accountId);
}
function claimInteractionCheck(id, attempt) {
  return (
    db
      .prepare(
        "UPDATE threads_interactions SET check_status='running' WHERE id=? AND check_attempt=? AND check_status='queued' AND status='unverified'",
      )
      .run(id, attempt).changes === 1
  );
}
const finishCheckTransaction = db.transaction(
  (id, attempt, { verified, replyUrl = null, message }) => {
    const row = getInteraction(id);
    if (
      !row ||
      row.status !== "unverified" ||
      row.check_status !== "running" ||
      row.check_attempt !== attempt
    )
      return false;
    if (typeof verified !== "boolean" || typeof message !== "string" || !message.trim())
      throw new Error("Hasil pemeriksaan tidak valid.");
    const canonical = replyUrl === null ? null : normalizeThreadsPostUrl(replyUrl);
    if (
      verified &&
      row.action === "comment" &&
      (!canonical ||
        canonical === row.post_url ||
        decodeURIComponent(new URL(canonical).pathname.split("/")[1].slice(1)).toLowerCase() !==
          row.expected_username?.toLowerCase())
    )
      throw new Error("Bukti URL balasan tidak valid.");
    if (replyUrl !== null && (!verified || row.action !== "comment"))
      throw new Error("Bukti pemeriksaan tidak valid.");
    db.prepare(
      "UPDATE threads_interactions SET status=?,reply_url=COALESCE(?,reply_url),finished_at=CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE finished_at END,check_status='completed',check_message=?,checked_at=CURRENT_TIMESTAMP WHERE id=?",
    ).run(
      verified ? "verified" : "unverified",
      canonical,
      Number(verified),
      message.slice(0, 500),
      id,
    );
    return true;
  },
);
function finishInteractionCheck(id, attempt, result) {
  return finishCheckTransaction.immediate(id, attempt, result);
}
function failInteractionCheck(id, attempt, message) {
  return (
    db
      .prepare(
        "UPDATE threads_interactions SET check_status='failed',check_message=?,checked_at=CURRENT_TIMESTAMP WHERE id=? AND check_attempt=? AND check_status IN ('queued','running')",
      )
      .run(String(message || "Pemeriksaan terhenti.").slice(0, 500), id, attempt).changes === 1
  );
}
module.exports = {
  listInteractions,
  recheckBlockedReason,
  reserveInteractionCheck,
  claimInteractionCheck,
  finishInteractionCheck,
  failInteractionCheck,
  saveReplyBaseline,
  getReplyBaseline,
  createInteraction,
  getInteraction,
  claimInteraction,
  markInteractionSubmitted,
  finishInteraction,
  recordInteractionUnverified,
  interruptInteractions,
};
