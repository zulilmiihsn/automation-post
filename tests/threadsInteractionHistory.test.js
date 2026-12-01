process.env.NODE_ENV = "test";
const data = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");
const store = require("../src/web/services/threadsInteractionStore");
let account;
beforeEach(() => {
  db.exec("SAVEPOINT history_test");
  account = data.addThreadsAccount("History account");
  data.markThreadsAccountLogin(account.id, { username: "operator" });
});
afterEach(() => db.exec("ROLLBACK TO history_test; RELEASE history_test"));
function create(index = 1, extra = {}) {
  const id = store.createInteraction({
    accountId: account.id,
    postUrl: `https://www.threads.com/@buyer/post/P${index}`,
    action: "like",
    username: "operator",
    ...extra,
  });
  store.claimInteraction(id);
  store.markInteractionSubmitted(id);
  return id;
}
test("history is account-scoped, paginated by a stable cursor, and excludes baseline evidence", () => {
  const ids = Array.from({ length: 5 }, (_, index) => create(index));
  create(99, { accountId: "another-account" });
  store.finishInteraction(ids[0], "verified");
  const first = store.listInteractions({ accountId: account.id, limit: 2 });
  expect(first.items.map((row) => row.id)).toEqual(ids.slice(-2).reverse());
  expect(first.counts).toMatchObject({ unverified: 4, verified: 1 });
  expect(first.items[0]).not.toHaveProperty("reply_baseline");
  expect(first.items[0]).toMatchObject({
    expected_username: "operator",
    can_recheck: true,
    account_name: "History account",
  });
  create(100);
  const second = store.listInteractions({
    accountId: account.id,
    limit: 2,
    beforeId: first.nextBeforeId,
  });
  expect(second.items.map((row) => row.id)).toEqual([ids[2], ids[1]]);
  const filtered = store.listInteractions({ accountId: account.id, status: "verified" });
  expect(filtered.items.map((row) => row.id)).toEqual([ids[0]]);
  expect(filtered.counts.unverified).toBe(5);
});
test("checks use compare-and-swap tokens and never release an ambiguous reservation", () => {
  const id = create();
  const first = store.reserveInteractionCheck(id, account.id);
  expect(first).toBe(1);
  expect(store.reserveInteractionCheck(id, account.id)).toBeNull();
  expect(store.claimInteractionCheck(id, first)).toBe(true);
  expect(store.claimInteractionCheck(id, first)).toBe(false);
  expect(
    store.finishInteractionCheck(id, first, { verified: false, message: "Not enough evidence" }),
  ).toBe(true);
  expect(store.getInteraction(id)).toMatchObject({
    status: "unverified",
    check_status: "completed",
  });
  expect(
    store.createInteraction({
      accountId: account.id,
      postUrl: store.getInteraction(id).post_url,
      action: "like",
    }),
  ).toBeNull();
  const second = store.reserveInteractionCheck(id, account.id);
  expect(second).toBe(2);
  expect(
    store.finishInteractionCheck(id, first, { verified: true, message: "Late stale result" }),
  ).toBe(false);
  expect(store.failInteractionCheck(id, first, "Late worker exit")).toBe(false);
  expect(store.claimInteractionCheck(id, second)).toBe(true);
  expect(
    store.finishInteractionCheck(id, second, { verified: true, message: "Active status observed" }),
  ).toBe(true);
  expect(store.getInteraction(id)).toMatchObject({
    status: "verified",
    check_status: "completed",
    check_attempt: 2,
  });
  expect(store.reserveInteractionCheck(id, account.id)).toBeNull();
});
test("never guesses a historical sender from the current account or accepts another account ID", () => {
  const missing = create(1, { username: null });
  expect(store.getInteraction(missing).expected_username).toBeNull();
  expect(store.reserveInteractionCheck(missing, account.id)).toBeNull();
  const id = create(2);
  expect(store.reserveInteractionCheck(id, "another-account")).toBeNull();
  data.markThreadsAccountLogin(account.id, { username: "switched" });
  expect(store.reserveInteractionCheck(id, account.id)).toBeNull();
});
test("old agent identity can be recovered only from a matching immutable run association", () => {
  const id = create(1, { username: null });
  const row = store.getInteraction(id);
  const run = data.createThreadsSearch(account.id, "", "agent", "goal", "Read", "api", true);
  data.claimThreadsSearch(run);
  data.bindThreadsAgentIdentity(run, "operator");
  data.startThreadsAgentStep(run, 1, "like", row.post_url, "Authorized");
  data.finishThreadsAgentStep(run, 1, [], "Submitted", row.post_url, id);
  expect(store.getInteraction(id).expected_username).toBe("operator");
  expect(store.reserveInteractionCheck(id, account.id)).toBe(1);
});
test("reply checks require the original baseline and save only a sender-matching proof URL", () => {
  const id = store.createInteraction({
    accountId: account.id,
    postUrl: "https://www.threads.com/@buyer/post/ROOT",
    action: "comment",
    comment: "Model apa?",
    username: "operator",
  });
  store.claimInteraction(id);
  expect(store.saveReplyBaseline(id, ["https://www.threads.com/@buyer/post/ROOT"])).toBe(true);
  store.markInteractionSubmitted(id);
  expect(store.saveReplyBaseline(id, [])).toBe(false);
  const attempt = store.reserveInteractionCheck(id, account.id);
  expect(attempt).toBe(1);
  store.claimInteractionCheck(id, attempt);
  expect(() =>
    store.finishInteractionCheck(id, attempt, {
      verified: true,
      replyUrl: "https://www.threads.com/@other/post/NEW",
      message: "Bad proof",
    }),
  ).toThrow(/URL/);
  expect(store.getInteraction(id).status).toBe("unverified");
  const replyUrl = "https://www.threads.com/@operator/post/NEW";
  expect(
    store.finishInteractionCheck(id, attempt, { verified: true, replyUrl, message: "Confirmed" }),
  ).toBe(true);
  expect(store.getInteraction(id)).toMatchObject({ status: "verified", reply_url: replyUrl });
  const old = create(2, { action: "comment", comment: "Old text" });
  expect(store.reserveInteractionCheck(old, account.id)).toBeNull();
});
test("restart interruption fails only the check and keeps deduplication intact", () => {
  const id = create();
  const attempt = store.reserveInteractionCheck(id, account.id);
  store.claimInteractionCheck(id, attempt);
  store.interruptInteractions();
  expect(store.getInteraction(id)).toMatchObject({ status: "unverified", check_status: "failed" });
  expect(
    store.finishInteractionCheck(id, attempt, { verified: true, message: "Stale result" }),
  ).toBe(false);
  expect(store.reserveInteractionCheck(id, account.id)).toBe(attempt + 1);
});
