process.env.NODE_ENV = "test";
const data = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");

beforeEach(() => db.exec("SAVEPOINT threads_identity_test"));
afterEach(() => db.exec("ROLLBACK TO threads_identity_test; RELEASE threads_identity_test"));
function running(accountId = "threads") {
  const id = data.createThreadsSearch(accountId, "", "agent", "goal", "Read a post", "api", true);
  data.claimThreadsSearch(id);
  return id;
}
test("adopts the authenticated legacy identity without moving profiles or changing history keys", () => {
  db.prepare("DELETE FROM threads_accounts WHERE id='threads'").run();
  const id = running();
  const before = db
    .prepare("SELECT count(*) AS count FROM threads_interactions WHERE account_id='threads'")
    .get();
  expect(() => data.bindThreadsAgentIdentity(id, "larisbanar")).toThrow(/tidak ditemukan/);
  data.bindThreadsAccountSession("threads", "larisbanar", { adoptLegacy: true });
  expect(data.bindThreadsAgentIdentity(id, "larisbanar")).toMatchObject({
    id: "threads",
    profile: "profiles/threads",
    username: "larisbanar",
    linked: true,
    is_active: true,
  });
  expect(data.getThreadsSearch(id).account_username).toBe("larisbanar");
  expect(data.getThreadsAccount("threads").last_login_at).toBeTruthy();
  expect(
    db
      .prepare("SELECT count(*) AS count FROM threads_interactions WHERE account_id='threads'")
      .get(),
  ).toEqual(before);
});
test("will not change the identity of a bound run, even after an account login changes", () => {
  const account = data.addThreadsAccount("Identity test");
  data.markThreadsAccountLogin(account.id, { username: "operator" });
  const id = running(account.id);
  data.bindThreadsAgentIdentity(id, "operator");
  data.markThreadsAccountLogin(account.id, { username: "other" });
  expect(() => data.bindThreadsAgentIdentity(id, "other")).toThrow(/run tidak boleh berubah/);
  expect(data.getThreadsSearch(id).account_username).toBe("operator");
});
test("rejects a switched browser account without mutating stored identity", () => {
  const account = data.addThreadsAccount("Identity test");
  data.markThreadsAccountLogin(account.id, { username: "operator" });
  const id = running(account.id);
  expect(() => data.bindThreadsAgentIdentity(id, "other")).toThrow(/berbeda/);
  expect(data.getThreadsSearch(id).account_username).toBeNull();
  expect(data.getThreadsAccount(account.id).username).toBe("operator");
});
test("does not import arbitrary missing accounts or reactivate disabled accounts", () => {
  expect(() => data.bindThreadsAgentIdentity(running("missing-test-account"), "operator")).toThrow(
    /tidak ditemukan/,
  );
  const account = data.addThreadsAccount("Disabled test");
  data.markThreadsAccountLogin(account.id, { username: "operator" });
  data.updateThreadsAccount(account.id, (item) => {
    item.is_active = false;
  });
  expect(() => data.bindThreadsAgentIdentity(running(account.id), "operator")).toThrow(
    /tidak aktif/,
  );
});
test("a login without a verified username cannot update the recorded identity", () => {
  const account = data.addThreadsAccount("Identity test");
  data.markThreadsAccountLogin(account.id, { username: "operator" });
  expect(() => data.markThreadsAccountLogin(account.id, { username: null })).toThrow(
    /tidak terverifikasi/,
  );
  expect(data.getThreadsAccount(account.id).username).toBe("operator");
});
test("an interaction from another account cannot be attached to the run or exposed in its results", () => {
  const id = running();
  const target = "https://www.threads.com/@buyer/post/ROOT";
  data.startThreadsAgentStep(id, 1, "reply", target, "Reply to target");
  const interactionId = Number(
    db
      .prepare(
        "INSERT INTO threads_interactions(account_id,post_url,action,comment_text,status) VALUES('other-account',?,'comment','Private text','unverified')",
      )
      .run(target).lastInsertRowid,
  );
  expect(() => data.finishThreadsAgentStep(id, 1, [], "Done", target, interactionId)).toThrow(
    /tidak cocok/,
  );
  expect(data.getThreadsSearch(id).steps[0]).toMatchObject({
    status: "running",
    interaction_id: null,
    reply_url: null,
  });
});
test("stopped or queued jobs cannot bind identities and malformed handles are rejected", () => {
  const queued = data.createThreadsSearch("threads", "", "agent", "goal", "Read", "api", true);
  expect(() => data.bindThreadsAgentIdentity(queued, "operator")).toThrow(/tidak lagi/);
  const stopped = running();
  data.requestThreadsAgentStop(stopped);
  expect(() => data.bindThreadsAgentIdentity(stopped, "operator")).toThrow(/berhenti/);
  for (const username of ["", "@operator", "name/path", null, "x".repeat(31)])
    expect(() => data.bindThreadsAgentIdentity(running(), username)).toThrow(/tidak valid/);
});
