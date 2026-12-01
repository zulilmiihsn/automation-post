process.env.NODE_ENV = "test";
require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");
const store = require("../src/web/services/threadsInteractionStore");
const account = `interaction-test-${process.pid}`;
const url = "https://www.threads.com/@buyer/post/ABC";
afterEach(() => db.prepare("DELETE FROM threads_interactions WHERE account_id=?").run(account));
test("persists ambiguous submissions and blocks duplicate attempts", () => {
  const id = store.createInteraction({
    accountId: account,
    postUrl: url,
    action: "comment",
    comment: "Masih mencari?",
  });
  expect(store.claimInteraction(id)).toBe(true);
  expect(store.markInteractionSubmitted(id)).toBe(true);
  expect(
    store.createInteraction({
      accountId: account,
      postUrl: url,
      action: "comment",
      comment: "Masih mencari?",
    }),
  ).toBeNull();
  expect(store.finishInteraction(id, "failed", "timeout")).toBe(false);
  store.interruptInteractions();
  expect(store.getInteraction(id).status).toBe("unverified");
  expect(store.finishInteraction(id, "verified")).toBe(true);
  expect(
    store.createInteraction({
      accountId: account,
      postUrl: url,
      action: "comment",
      comment: "Balasan lain",
    }),
  ).toBeNull();
});
test("persists submit time and verified reply permalink without making ambiguity retryable", () => {
  const id = store.createInteraction({
    accountId: account,
    postUrl: url,
    action: "comment",
    comment: "Ada model apa?",
  });
  store.claimInteraction(id);
  store.markInteractionSubmitted(id);
  expect(Number.isFinite(Date.parse(store.getInteraction(id).submitted_at))).toBe(true);
  expect(store.recordInteractionUnverified(id, "Proof timed out")).toBe(true);
  expect(store.finishInteraction(id, "failed")).toBe(false);
  const replyUrl = "https://www.threads.com/@operator/post/NEW";
  expect(store.finishInteraction(id, "verified", null, replyUrl)).toBe(true);
  expect(store.getInteraction(id)).toMatchObject({
    status: "verified",
    reply_url: replyUrl,
    error: null,
  });
  expect(store.recordInteractionUnverified(id, "Late error")).toBe(false);
});
test("rejects invalid proof URLs and proof URLs on non-reply actions", () => {
  const id = store.createInteraction({ accountId: account, postUrl: url, action: "like" });
  store.claimInteraction(id);
  store.markInteractionSubmitted(id);
  expect(() =>
    store.finishInteraction(id, "verified", null, "https://evil.example/post/NEW"),
  ).toThrow(/URL/);
  expect(
    store.finishInteraction(id, "verified", null, "https://www.threads.com/@operator/post/NEW"),
  ).toBe(false);
  expect(store.getInteraction(id).status).toBe("unverified");
});
test("rejects invalid URL and empty comment", () => {
  expect(() =>
    store.createInteraction({
      accountId: account,
      postUrl: "https://evil.example/",
      action: "like",
    }),
  ).toThrow();
  expect(() =>
    store.createInteraction({ accountId: account, postUrl: url, action: "comment", comment: " " }),
  ).toThrow();
});
