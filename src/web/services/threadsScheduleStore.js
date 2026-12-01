const { db } = require("./database");

const createTransaction = db.transaction(
  ({ accountId, listingId, topic, scheduledAt, expectedHash }) => {
    const existing = db
      .prepare(
        `SELECT 1 FROM threads_schedules WHERE account_id = ? AND listing_id = ? AND status IN ('scheduled', 'running', 'unverified') LIMIT 1`,
      )
      .get(accountId, listingId);
    if (existing) return null;
    return Number(
      db
        .prepare(
          `INSERT INTO threads_schedules (account_id, listing_id, topic, scheduled_at, expected_hash) VALUES (?, ?, ?, ?, ?)`,
        )
        .run(accountId, listingId, topic, scheduledAt, expectedHash).lastInsertRowid,
    );
  },
);

function createThreadsSchedule(data) {
  return createTransaction.immediate(data);
}
function listThreadsSchedules(accountId) {
  return db
    .prepare(
      `SELECT s.*, p.post_url FROM threads_schedules s LEFT JOIN threads_posts p ON p.id = s.attempt_id WHERE s.account_id = ? ORDER BY s.id DESC LIMIT 100`,
    )
    .all(accountId);
}
function cancelThreadsSchedule(id) {
  return (
    db
      .prepare(
        `UPDATE threads_schedules SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'scheduled'`,
      )
      .run(id).changes === 1
  );
}
function markMissedThreadsSchedules({ onStartup = false } = {}) {
  const cutoff = onStartup ? "-0 seconds" : "-60 seconds";
  return db
    .prepare(
      `UPDATE threads_schedules SET status = 'missed', error = 'Jadwal terlewat saat aplikasi tidak berjalan atau terlambat; tidak dikirim', updated_at = CURRENT_TIMESTAMP WHERE status = 'scheduled' AND scheduled_at < datetime('now', ?)`,
    )
    .run(cutoff).changes;
}
function getDueThreadsSchedules() {
  return db
    .prepare(
      `SELECT * FROM threads_schedules WHERE status = 'scheduled' AND scheduled_at <= datetime('now') ORDER BY scheduled_at, id`,
    )
    .all();
}
function claimThreadsSchedule(id) {
  return (
    db
      .prepare(
        `UPDATE threads_schedules SET status = 'running', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'scheduled' AND scheduled_at <= datetime('now')`,
      )
      .run(id).changes === 1
  );
}
function finishThreadsSchedule(id, status, error = null) {
  if (!["published", "unverified", "failed", "skipped", "missed"].includes(status))
    throw new Error("Status jadwal tidak valid");
  return (
    db
      .prepare(
        `UPDATE threads_schedules SET status = ?, error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'`,
      )
      .run(status, error, id).changes === 1
  );
}
function getThreadsSchedule(id) {
  return db
    .prepare(
      `SELECT s.*, p.status AS attempt_status, p.post_url FROM threads_schedules s LEFT JOIN threads_posts p ON p.id = s.attempt_id WHERE s.id = ?`,
    )
    .get(id);
}
function reconcileThreadsSchedules() {
  return db
    .prepare(
      `UPDATE threads_schedules SET status = (SELECT status FROM threads_posts WHERE id = threads_schedules.attempt_id), updated_at = CURRENT_TIMESTAMP WHERE status = 'unverified' AND attempt_id IS NOT NULL AND (SELECT status FROM threads_posts WHERE id = threads_schedules.attempt_id) IN ('published', 'failed')`,
    )
    .run().changes;
}
function interruptThreadsSchedules() {
  return db
    .prepare(
      `UPDATE threads_schedules SET status = 'unverified', error = 'Proses terputus; periksa riwayat Threads sebelum mencoba lagi', updated_at = CURRENT_TIMESTAMP WHERE status = 'running'`,
    )
    .run().changes;
}
module.exports = {
  createThreadsSchedule,
  listThreadsSchedules,
  cancelThreadsSchedule,
  markMissedThreadsSchedules,
  getDueThreadsSchedules,
  claimThreadsSchedule,
  finishThreadsSchedule,
  getThreadsSchedule,
  reconcileThreadsSchedules,
  interruptThreadsSchedules,
};
