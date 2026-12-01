process.env.NODE_ENV = "test";

const DataService = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");

describe("Threads post store", () => {
  const accountId = `threads_test_${process.pid}_${Date.now()}`;
  let createdThreadsAccountId = null;

  afterAll(async () => {
    db.prepare("DELETE FROM threads_posts WHERE account_id = ?").run(accountId);
    if (createdThreadsAccountId) await DataService.deleteThreadsAccount(createdThreadsAccountId);
  });

  test("blocks repeat attempts while posting or unverified, and records published posts", () => {
    const attemptId = DataService.recordThreadsAttempt({
      accountId,
      listingId: 987654,
      text: "Test thread",
      imagePath: "assets/test.png",
    });

    expect(DataService.wasRecentlyPosted(accountId, 987654)).toBe(true);
    DataService.markThreadsPost(attemptId, { status: "unverified" });
    expect(DataService.wasRecentlyPosted(accountId, 987654)).toBe(true);
    DataService.markThreadsPost(attemptId, { status: "failed" });
    expect(DataService.wasRecentlyPosted(accountId, 987654)).toBe(false);

    DataService.markThreadsPost(attemptId, {
      status: "published",
      postUrl: "https://www.threads.com/@test/post/123",
    });

    expect(DataService.wasRecentlyPosted(accountId, 987654)).toBe(true);
    const rows = DataService.listThreadsPosts({ accountId, limit: 5 });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      status: "published",
      post_url: "https://www.threads.com/@test/post/123",
    });
  });

  test("claims attempts atomically and never bypasses unresolved attempts", () => {
    const attempt = { accountId, listingId: 987655, text: "Test" };
    const id = DataService.claimThreadsAttempt(attempt);
    expect(id).toBeTruthy();
    expect(DataService.claimThreadsAttempt(attempt)).toBeNull();
    expect(DataService.claimThreadsAttempt(attempt, { force: true })).toBeNull();
    DataService.markThreadsPost(id, { status: "unverified" });
    db.prepare(
      "UPDATE threads_posts SET attempted_at = datetime('now', '-30 days'), posted_at = datetime('now', '-30 days') WHERE id = ?",
    ).run(id);
    expect(DataService.wasRecentlyPosted(accountId, 987655)).toBe(true);
    expect(DataService.claimThreadsAttempt(attempt, { force: true })).toBeNull();
    DataService.markThreadsPost(id, { status: "failed" });
    expect(DataService.claimThreadsAttempt(attempt)).toBeTruthy();
  });

  test("manual resolution only changes unverified attempts", () => {
    const id = DataService.recordThreadsAttempt({ accountId, listingId: 987656, text: "Test" });
    expect(DataService.resolveThreadsPost(id, { status: "failed" })).toBe(false);
    DataService.markThreadsPost(id, { status: "unverified" });
    expect(
      DataService.resolveThreadsPost(id, {
        status: "published",
        postUrl: "https://www.threads.com/@test/post/1",
      }),
    ).toBe(true);
    expect(DataService.resolveThreadsPost(id, { status: "failed" })).toBe(false);
  });

  test("creates, updates, and marks a Threads account login", async () => {
    const account = await DataService.addThreadsAccount(`Test Threads ${Date.now()}`);
    createdThreadsAccountId = account.id;

    expect(account.linked).toBe(false);
    expect(account.profile).toBe(`profiles/threads_accounts/${account.id}`);

    DataService.markThreadsAccountLogin(account.id, { username: "test_threads" });
    const linked = DataService.getThreadsAccount(account.id);
    expect(linked.linked).toBe(true);
    expect(linked.username).toBe("test_threads");
    expect(linked.last_login_at).toBeTruthy();

    DataService.updateThreadsAccount(account.id, (item) => {
      item.name = "Renamed Threads";
      item.is_active = false;
    });
    const renamed = DataService.getThreadsAccount(account.id);
    expect(renamed.name).toBe("Renamed Threads");
    expect(renamed.is_active).toBe(false);
  });
});
