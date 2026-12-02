const { db } = require("./database");

const createTransaction = db.transaction(
  ({ accountId, listingId, caption, scheduledAt, expectedHash }) => {
    const existing = db
      .prepare(
        `SELECT 1 FROM instagram_schedules
         WHERE account_id = ? AND listing_id = ? AND status IN ('scheduled', 'running', 'unverified')
         LIMIT 1`,
      )
      .get(accountId, listingId);
    if (existing) return null;
    return Number(
      db
        .prepare(
          `INSERT INTO instagram_schedules (account_id, listing_id, caption, scheduled_at, expected_hash)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(accountId, listingId, caption, scheduledAt, expectedHash).lastInsertRowid,
    );
  },
);

function createInstagramSchedule(data) {
  return createTransaction.immediate(data);
}

function listInstagramSchedules(accountId) {
  return db
    .prepare(
      `SELECT s.*, p.post_url FROM instagram_schedules s
       LEFT JOIN instagram_posts p ON p.id = s.post_id
       WHERE s.account_id = ? ORDER BY s.id DESC LIMIT 100`,
    )
    .all(accountId);
}

function cancelInstagramSchedule(id) {
  return (
    db
      .prepare(
        `UPDATE instagram_schedules SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'scheduled'`,
      )
      .run(id).changes === 1
  );
}

function markMissedInstagramSchedules({ onStartup = false } = {}) {
  return db
    .prepare(
      `UPDATE instagram_schedules
       SET status = 'missed', error = 'Jadwal terlewat saat aplikasi tidak berjalan atau terlambat; tidak dikirim',
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'scheduled' AND scheduled_at < datetime('now', ?)`,
    )
    .run(onStartup ? "-0 seconds" : "-60 seconds").changes;
}

function getDueInstagramSchedules() {
  return db
    .prepare(
      `SELECT * FROM instagram_schedules
       WHERE status = 'scheduled' AND scheduled_at <= datetime('now')
       ORDER BY scheduled_at, id`,
    )
    .all();
}

function claimInstagramSchedule(id) {
  return (
    db
      .prepare(
        `UPDATE instagram_schedules SET status = 'running', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'scheduled' AND scheduled_at <= datetime('now')`,
      )
      .run(id).changes === 1
  );
}

function finishInstagramSchedule(id, status, error = null) {
  if (!["published", "unverified", "failed", "skipped", "missed"].includes(status))
    throw new Error("Status jadwal tidak valid");
  return (
    db
      .prepare(
        `UPDATE instagram_schedules SET status = ?, error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'running'`,
      )
      .run(status, error, id).changes === 1
  );
}

function getInstagramSchedule(id) {
  return db
    .prepare(
      `SELECT s.*, p.status AS attempt_status, p.post_url FROM instagram_schedules s
       LEFT JOIN instagram_posts p ON p.id = s.post_id WHERE s.id = ?`,
    )
    .get(id);
}

function reconcileInstagramSchedules() {
  return db
    .prepare(
      `UPDATE instagram_schedules
       SET status = (SELECT status FROM instagram_posts WHERE id = instagram_schedules.post_id),
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'unverified' AND post_id IS NOT NULL
         AND (SELECT status FROM instagram_posts WHERE id = instagram_schedules.post_id)
             IN ('published', 'failed')`,
    )
    .run().changes;
}

function interruptInstagramSchedules() {
  return db
    .prepare(
      `UPDATE instagram_schedules
       SET status = 'unverified', error = 'Proses terputus; periksa riwayat Instagram sebelum mencoba lagi',
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'running'`,
    )
    .run().changes;
}

module.exports = {
  cancelInstagramSchedule,
  claimInstagramSchedule,
  createInstagramSchedule,
  finishInstagramSchedule,
  getDueInstagramSchedules,
  getInstagramSchedule,
  interruptInstagramSchedules,
  listInstagramSchedules,
  markMissedInstagramSchedules,
  reconcileInstagramSchedules,
};
