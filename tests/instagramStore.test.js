process.env.NODE_ENV = "test";

const DataService = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");

describe("Instagram store", () => {
  let accountId = null;

  afterAll(async () => {
    if (!accountId) return;
    db.prepare("DELETE FROM instagram_metrics WHERE account_id = ?").run(accountId);
    db.prepare("DELETE FROM instagram_posts WHERE account_id = ?").run(accountId);
    db.prepare("DELETE FROM instagram_dm_attempts WHERE account_id = ?").run(accountId);
    db.prepare("DELETE FROM instagram_messages WHERE thread_key LIKE ?").run(`${accountId}::%`);
    db.prepare("DELETE FROM instagram_threads WHERE account_id = ?").run(accountId);
    await DataService.deleteInstagramAccount(accountId);
  });

  test("creates profiles for both account types and records login identity", () => {
    const personal = DataService.addInstagramAccount("Personal IG", "personal");
    const business = DataService.addInstagramAccount("Business IG", "business");
    accountId = personal.id;

    expect(personal).toMatchObject({
      name: "Personal IG",
      account_type: "personal",
      linked: false,
    });
    expect(business.account_type).toBe("business");
    expect(business.profile).toContain("profiles/instagram_accounts/");

    DataService.markInstagramAccountLogin(personal.id, { username: "personal_ig" });
    expect(DataService.getInstagramAccount(personal.id)).toMatchObject({
      linked: true,
      username: "personal_ig",
    });
    expect(() =>
      DataService.markInstagramAccountLogin(personal.id, { username: "not valid!" }),
    ).toThrow();
    DataService.deleteInstagramAccount(business.id);
  });

  test("claims one attempt per listing and keeps unresolved attempts blocked", () => {
    const attempt = {
      accountId,
      listingId: 987701,
      caption: "Jual motor",
      imagePath: "assets/test.jpg",
    };
    const id = DataService.claimInstagramAttempt(attempt);
    expect(id).toBeTruthy();
    expect(DataService.claimInstagramAttempt(attempt)).toBeNull();
    expect(DataService.claimInstagramAttempt(attempt, { force: true })).toBeNull();

    DataService.markInstagramPost(id, { status: "unverified", error: "no permalink" });
    expect(DataService.getInstagramPost(id).posted_at).not.toBeNull();
    expect(DataService.claimInstagramAttempt(attempt)).toBeNull();
    DataService.markInstagramPost(id, { status: "failed" });
    expect(DataService.getInstagramPost(id).posted_at).toBeNull();
    expect(DataService.claimInstagramAttempt(attempt)).toBeTruthy();
  });

  test("reserves DM attempts against duplicate incoming messages", () => {
    const url = "https://www.instagram.com/direct/t/12345/";
    const hash = "abc123";
    expect(DataService.reserveInstagramDm(accountId, url, hash)).toBe(true);
    expect(DataService.reserveInstagramDm(accountId, url, hash)).toBe(false);
    expect(DataService.updateInstagramDmAttempt(accountId, url, hash, "submitted")).toBe(true);
    expect(DataService.updateInstagramDmAttempt(accountId, url, hash, "submitted")).toBe(false);
  });

  test("reuses a thread by URL and separates duplicate display names", () => {
    const first = DataService.upsertInstagramThread({
      accountId,
      buyer: "Instagram User",
      href: "https://www.instagram.com/direct/t/501/",
    });
    const same = DataService.upsertInstagramThread({
      accountId,
      buyer: "501",
      href: "https://www.instagram.com/direct/t/501/",
    });
    expect(same).toBe(first);

    const second = DataService.upsertInstagramThread({
      accountId,
      buyer: "Instagram User",
      href: "https://www.instagram.com/direct/t/502/",
    });
    expect(second).not.toBe(first);
    const keys = DataService.listInstagramThreads({ accountId }).map((row) => row.key);
    expect(keys).toEqual(expect.arrayContaining([first, second]));
  });

  test("stores thread messages and metrics for analytics", () => {
    const key = DataService.upsertInstagramThread({
      accountId,
      buyer: "buyer_1",
      href: "https://www.instagram.com/direct/t/999/",
    });
    DataService.addInstagramMessage(key, "human", "Halo", {
      messageId: "m1",
      directionVerified: true,
    });
    DataService.addInstagramMessage(key, "bot", "Halo kak", { directionVerified: false });
    expect(
      DataService.addInstagramMessage(key, "human", "Halo", {
        messageId: "m1",
        directionVerified: true,
      }),
    ).toBeNull();
    const messages = DataService.getInstagramMessages(key);
    expect(messages).toHaveLength(2);
    expect(messages[0]).toMatchObject({ sender: "human", direction_verified: true });

    DataService.saveInstagramMetrics(accountId, null, { likes: 12, comments: 3 });
    const analytics = DataService.getInstagramAnalytics({ accountId });
    expect(analytics.totals).toEqual({ likes: 12, comments: 3 });
    expect(analytics.metrics).toHaveLength(1);
  });
});
