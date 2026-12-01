const { db } = require("./database");
const { bindThreadsAccountSession } = require("./threadsStore");

const bindIdentity = db.transaction((id, username) => {
  const run = db
    .prepare(
      "SELECT account_id,account_username FROM threads_searches WHERE id=? AND source='agent' AND status='running' AND stop_requested=0",
    )
    .get(id);
  if (!run) throw new Error("Agent tidak lagi berjalan atau sudah diminta berhenti.");
  if (run.account_username && run.account_username.toLowerCase() !== String(username).toLowerCase())
    throw new Error("Identitas akun run tidak boleh berubah.");
  const account = bindThreadsAccountSession(run.account_id, username);
  db.prepare("UPDATE threads_searches SET account_username=? WHERE id=?").run(account.username, id);
  return account;
});
function bindThreadsAgentIdentity(id, username) {
  return bindIdentity.immediate(id, username);
}

function startThreadsAgentStep(id, number, action, target, reason) {
  return (
    db
      .prepare(
        "INSERT INTO threads_agent_steps (search_id,step_no,action,target,reason,status) SELECT ?,?,?,?,?,'running' WHERE EXISTS (SELECT 1 FROM threads_searches WHERE id=? AND source='agent' AND status='running' AND stop_requested=0)",
      )
      .run(id, number, action, target, reason, id).changes === 1
  );
}
function requestThreadsAgentStop(id) {
  return (
    db
      .prepare(
        "UPDATE threads_searches SET stop_requested=1 WHERE id=? AND source='agent' AND status IN ('queued','running')",
      )
      .run(id).changes === 1
  );
}
const saveStep = db.transaction((id, number, items, message, originUrl, interactionId) => {
  const running = db
    .prepare("SELECT 1 FROM threads_searches WHERE id=? AND source='agent' AND status='running'")
    .get(id);
  if (!running) throw new Error("Agent tidak lagi berjalan.");
  const insert = db.prepare(
    "INSERT OR IGNORE INTO threads_search_results (search_id,post_url,author,body,published_at,ocr_status,ocr_text,kind,branch_key,origin_url,source_step,has_image) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
  );
  const updateOcr = db.prepare(
    "UPDATE threads_search_results SET ocr_status=?,ocr_text=? WHERE search_id=? AND post_url=?",
  );
  const markImage = db.prepare(
    "UPDATE threads_search_results SET has_image=1 WHERE search_id=? AND post_url=?",
  );
  for (const item of items) {
    insert.run(
      id,
      item.url,
      item.author,
      item.body,
      item.publishedAt,
      item.ocr?.status || null,
      item.ocr?.text || null,
      item.kind || null,
      item.branchKey || null,
      originUrl || null,
      number,
      item.hasImage ? 1 : 0,
    );
    if (item.ocr) updateOcr.run(item.ocr.status, item.ocr.text || null, id, item.url);
    if (item.hasImage) markImage.run(id, item.url);
  }
  if (
    interactionId !== null &&
    !db
      .prepare(
        "SELECT 1 FROM threads_interactions i JOIN threads_searches r ON r.id=? JOIN threads_agent_steps s ON s.search_id=r.id AND s.step_no=? WHERE i.id=? AND i.account_id=r.account_id AND i.post_url=s.target AND i.action=CASE s.action WHEN 'reply' THEN 'comment' ELSE s.action END",
      )
      .get(id, number, interactionId)
  )
    throw new Error("Interaksi tidak cocok dengan langkah agent.");
  db.prepare(
    "UPDATE threads_agent_steps SET status='completed',message=?,count=?,interaction_id=? WHERE search_id=? AND step_no=? AND status='running'",
  ).run(String(message || "").slice(0, 1000), items.length, interactionId, id, number);
});
function finishThreadsAgentStep(id, number, items, message, originUrl, interactionId = null) {
  saveStep.immediate(id, number, items, message, originUrl, interactionId);
}
function failThreadsAgentStep(id, number, error) {
  db.prepare(
    "UPDATE threads_agent_steps SET status='failed',message=? WHERE search_id=? AND step_no=? AND status='running'",
  ).run(String(error || "Gagal").slice(0, 500), id, number);
}
const saveFindings = db.transaction((id, findings) => {
  const insert = db.prepare(
    "INSERT INTO threads_agent_findings (search_id,post_url,reason) SELECT ?,?,? WHERE EXISTS (SELECT 1 FROM threads_search_results WHERE search_id=? AND post_url=?) ON CONFLICT(search_id,post_url) DO UPDATE SET reason=excluded.reason",
  );
  for (const item of findings) insert.run(id, item.url, item.reason, id, item.url);
});
function saveThreadsAgentFindings(id, findings) {
  saveFindings.immediate(id, findings);
}
function completeThreadsAgent(id, message) {
  return (
    db
      .prepare(
        "UPDATE threads_searches SET status='completed',message=?,finished_at=CURRENT_TIMESTAMP WHERE id=? AND source='agent' AND status='running'",
      )
      .run(String(message || "").slice(0, 2000), id).changes === 1
  );
}
module.exports = {
  bindThreadsAgentIdentity,
  startThreadsAgentStep,
  requestThreadsAgentStop,
  finishThreadsAgentStep,
  failThreadsAgentStep,
  saveThreadsAgentFindings,
  completeThreadsAgent,
};
