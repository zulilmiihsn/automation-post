const { db } = require("./database");

function createThreadsSearch(
  accountId,
  query,
  source = "search",
  targetType = "home",
  target = "",
  engine = "api",
  allowInteractions = false,
) {
  if (
    !["search", "feed", "conversation", "agent"].includes(source) ||
    !["home", "topic", "profile", "post", "goal"].includes(targetType) ||
    !["api", "codex"].includes(engine)
  )
    throw new Error("Sumber Threads tidak valid.");
  if (typeof allowInteractions !== "boolean" || (allowInteractions && source !== "agent"))
    throw new Error("Izin interaksi tidak valid.");
  return Number(
    db
      .prepare(
        "INSERT INTO threads_searches (account_id, query, source, target_type, target, engine, allow_interactions) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .run(accountId, query, source, targetType, target, engine, Number(allowInteractions))
      .lastInsertRowid,
  );
}
function getThreadsSearch(id) {
  const search = db.prepare("SELECT * FROM threads_searches WHERE id = ?").get(Number(id));
  if (!search) return null;
  const order = search.source === "search" ? "published_at DESC" : "id ASC";
  const results = db
    .prepare(
      `SELECT post_url, author, body, published_at, ocr_status, ocr_text, kind, branch_key, origin_url, source_step, has_image FROM threads_search_results WHERE search_id = ? ORDER BY ${order} LIMIT 100`,
    )
    .all(Number(id));
  if (search.source !== "agent") return { ...search, results };
  const steps = db
    .prepare(
      "SELECT s.step_no,s.action,s.target,s.reason,s.status,s.message,s.count,s.interaction_id,i.status AS interaction_status,i.reply_url FROM threads_agent_steps s JOIN threads_searches r ON r.id=s.search_id LEFT JOIN threads_interactions i ON i.id=s.interaction_id AND i.account_id=r.account_id AND i.post_url=s.target AND i.action=CASE s.action WHEN 'reply' THEN 'comment' ELSE s.action END WHERE s.search_id=? ORDER BY s.step_no",
    )
    .all(Number(id));
  const findings = db
    .prepare("SELECT post_url, reason FROM threads_agent_findings WHERE search_id = ? ORDER BY id")
    .all(Number(id));
  return { ...search, results, steps, findings };
}
function getLatestThreadsSearch(accountId, source = "search") {
  if (!["search", "feed", "conversation", "agent"].includes(source))
    throw new Error("Sumber Threads tidak valid.");
  const row = db
    .prepare(
      "SELECT id FROM threads_searches WHERE account_id = ? AND source = ? ORDER BY id DESC LIMIT 1",
    )
    .get(accountId, source);
  return row ? getThreadsSearch(row.id) : null;
}
function claimThreadsSearch(id) {
  return (
    db
      .prepare("UPDATE threads_searches SET status = 'running' WHERE id = ? AND status = 'queued'")
      .run(Number(id)).changes === 1
  );
}
const finishTransaction = db.transaction((id, results, message) => {
  const update = db
    .prepare(
      "UPDATE threads_searches SET status = 'completed', message = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'",
    )
    .run(message, Number(id));
  if (!update.changes) return false;
  const insert = db.prepare(
    "INSERT INTO threads_search_results (search_id, post_url, author, body, published_at, ocr_status, ocr_text, kind, branch_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  for (const item of results)
    insert.run(
      Number(id),
      item.url,
      item.author,
      item.body,
      item.publishedAt,
      item.ocr?.status || null,
      item.ocr?.text || null,
      item.kind || null,
      item.branchKey || null,
    );
  return true;
});
function finishThreadsSearch(id, results, message) {
  return finishTransaction.immediate(id, results, message);
}
const failSearch = db.transaction((id, error) => {
  const message = String(error || "Pemeriksaan terputus").slice(0, 500);
  const changed = db
    .prepare(
      "UPDATE threads_searches SET status = 'failed', error = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('queued', 'running')",
    )
    .run(message, Number(id)).changes;
  if (changed)
    db.prepare(
      "UPDATE threads_agent_steps SET status='failed', message=? WHERE search_id=? AND status='running'",
    ).run(message, Number(id));
  return changed === 1;
});
function failThreadsSearch(id, error) {
  return failSearch.immediate(id, error);
}
const interruptSearches = db.transaction(() => {
  db.prepare(
    "UPDATE threads_agent_steps SET status='failed', message='Proses terputus saat aplikasi dimulai ulang' WHERE status='running' AND search_id IN (SELECT id FROM threads_searches WHERE status IN ('queued','running'))",
  ).run();
  return db
    .prepare(
      "UPDATE threads_searches SET status = 'failed', error = 'Proses terputus saat aplikasi dimulai ulang', finished_at = CURRENT_TIMESTAMP WHERE status IN ('queued', 'running')",
    )
    .run().changes;
});
function interruptThreadsSearches() {
  return interruptSearches.immediate();
}
module.exports = {
  createThreadsSearch,
  getThreadsSearch,
  getLatestThreadsSearch,
  claimThreadsSearch,
  finishThreadsSearch,
  failThreadsSearch,
  interruptThreadsSearches,
};
