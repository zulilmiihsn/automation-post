const { db } = require("./database");

const createTransaction = db.transaction(
  ({ accountId, listingId, text, scheduledAt, expectedHash }) => {
    const existing = db
      .prepare(
        `SELECT 1 FROM x_schedules
         WHERE account_id = ? AND listing_id = ? AND status IN ('scheduled', 'running', 'unverified')
         LIMIT 1`,
      )
      .get(accountId, listingId);
    if (existing) return null;
    return Number(
      db
        .prepare(
          `INSERT INTO x_schedules (account_id, listing_id, text, scheduled_at, expected_hash)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .run(accountId, listingId, text, scheduledAt, expectedHash).lastInsertRowid,
    );
  },
);

function createXSchedule(data) {
  return createTransaction.immediate(data);
}

function listXSchedules(accountId = null) {
  if (accountId) {
    return db
      .prepare(
        `SELECT s.*, p.post_url FROM x_schedules s
         LEFT JOIN x_posts p ON p.id = s.post_id
         WHERE s.account_id = ? ORDER BY s.id DESC LIMIT 100`,
      )
      .all(accountId);
  }
  return db
    .prepare(
      `SELECT s.*, p.post_url FROM x_schedules s
       LEFT JOIN x_posts p ON p.id = s.post_id
       ORDER BY s.id DESC LIMIT 100`,
    )
    .all();
}

function cancelXSchedule(id) {
  return (
    db
      .prepare(
        `UPDATE x_schedules SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'scheduled'`,
      )
      .run(id).changes === 1
  );
}

function markMissedXSchedules({ onStartup = false } = {}) {
  return db
    .prepare(
      `UPDATE x_schedules
       SET status = 'missed', error = 'Jadwal terlewat saat aplikasi tidak berjalan atau terlambat; tidak dikirim',
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'scheduled' AND scheduled_at < datetime('now', ?)`,
    )
    .run(onStartup ? "-0 seconds" : "-60 seconds").changes;
}

function getDueXSchedules() {
  return db
    .prepare(
      `SELECT * FROM x_schedules
       WHERE status = 'scheduled' AND scheduled_at <= datetime('now')
       ORDER BY scheduled_at, id`,
    )
    .all();
}

function claimXSchedule(id) {
  return (
    db
      .prepare(
        `UPDATE x_schedules SET status = 'running', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'scheduled' AND scheduled_at <= datetime('now')`,
      )
      .run(id).changes === 1
  );
}

function finishXSchedule(id, status, error = null) {
  if (!["published", "unverified", "failed", "skipped", "missed"].includes(status))
    throw new Error("Status jadwal tidak valid");
  return (
    db
      .prepare(
        `UPDATE x_schedules SET status = ?, error = ?, updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'running'`,
      )
      .run(status, error, id).changes === 1
  );
}

function getXSchedule(id) {
  return db
    .prepare(
      `SELECT s.*, p.status AS attempt_status, p.post_url FROM x_schedules s
       LEFT JOIN x_posts p ON p.id = s.post_id WHERE s.id = ?`,
    )
    .get(id);
}

function reconcileXSchedules() {
  return db
    .prepare(
      `UPDATE x_schedules
       SET status = (SELECT status FROM x_posts WHERE id = x_schedules.post_id),
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'unverified' AND post_id IS NOT NULL
         AND (SELECT status FROM x_posts WHERE id = x_schedules.post_id)
             IN ('published', 'failed')`,
    )
    .run().changes;
}

function interruptXSchedules() {
  return db
    .prepare(
      `UPDATE x_schedules
       SET status = 'unverified', error = 'Proses terputus; periksa riwayat X sebelum mencoba lagi',
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'running'`,
    )
    .run().changes;
}

module.exports = {
  cancelXSchedule,
  claimXSchedule,
  createXSchedule,
  finishXSchedule,
  getDueXSchedules,
  getXSchedule,
  interruptXSchedules,
  listXSchedules,
  markMissedXSchedules,
  reconcileXSchedules,
};
