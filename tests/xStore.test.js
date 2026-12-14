process.env.NODE_ENV = "test";

jest.mock("../src/web/services/database", () => {
  const Database = require("better-sqlite3");
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  return { db };
});

const DataService = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");
const {
  isReservedProfile,
  reservedProfileDirs,
  xProfilesDir,
} = require("../src/web/services/storagePaths");

describe("X store, schedule store, and DM store", () => {
  let accountId = null;

  afterAll(() => {
    try {
      if (accountId) DataService.deleteXAccount(accountId);
    } finally {
      db.close();
    }
  });

  test("registers x_accounts as a reserved profile directory", () => {
    expect(reservedProfileDirs.has("x_accounts")).toBe(true);
    expect(isReservedProfile("profiles/x_accounts")).toBe(true);
    expect(xProfilesDir.replace(/\\/g, "/")).toMatch(/profiles\/x_accounts$/);
  });

  test("manages X accounts with username validation and profile path", () => {
    const first = DataService.addXAccount("Akun X Utama");
    const second = DataService.addXAccount("Akun X Cadangan");
    accountId = first.id;

    expect(first).toMatchObject({
      name: "Akun X Utama",
      linked: false,
      is_active: true,
    });
    expect(first.id).toMatch(/^x_\d+$/);
    expect(first.profile).toBe(`profiles/x_accounts/${first.id}`);
    expect(second.id).not.toBe(first.id);

    DataService.markXAccountLogin(first.id, { username: "motor_berau_1" });
    expect(DataService.getXAccount(first.id)).toMatchObject({
      linked: true,
      username: "motor_berau_1",
      last_error: null,
    });

    expect(() =>
      DataService.markXAccountLogin(first.id, { username: "username_too_long_16" }),
    ).toThrow();
    expect(() => DataService.markXAccountLogin(first.id, { username: "bad.handle!" })).toThrow();

    DataService.markXAccountError(first.id, "Sesi berakhir");
    expect(DataService.getXAccount(first.id).last_error).toBe("Sesi berakhir");

    expect(
      DataService.updateXAccount(first.id, (acc) => {
        acc.name = "Akun X Updated";
      }),
    ).toBe(true);
    expect(DataService.getXAccount(first.id).name).toBe("Akun X Updated");

    expect(DataService.listXAccounts().length).toBeGreaterThanOrEqual(2);
    expect(DataService.deleteXAccount(second.id)).toBe(true);
    expect(DataService.getXAccount(second.id)).toBeNull();
  });

  test("claims one post attempt atomically and validates schedule integrity", () => {
    const attempt = {
      accountId,
      listingId: 5001,
      text: "Honda Beat 2024 - Rp15.000.000",
      imagePath: null,
    };

    const id = DataService.claimXAttempt(attempt);
    expect(id).toBeTruthy();
    expect(DataService.claimXAttempt(attempt)).toBeNull();
    expect(DataService.claimXAttempt(attempt, { force: true })).toBeNull();

    DataService.markXPost(id, { status: "unverified", error: "permalink tidak terbaca" });
    expect(DataService.getXPost(id).posted_at).not.toBeNull();
    expect(DataService.claimXAttempt(attempt)).toBeNull();
    expect(DataService.claimXAttempt(attempt, { force: true })).toBeNull();

    DataService.markXPostFailed(id, "gagal sebelum kirim");
    expect(DataService.getXPost(id).posted_at).toBeNull();
    expect(DataService.wasRecentlyPostedX(accountId, 5001)).toBe(false);

    const secondId = DataService.claimXAttempt(attempt);
    expect(secondId).toBeTruthy();
    DataService.markXPost(secondId, {
      status: "published",
      postUrl: "https://x.com/motor_berau_1/status/1234567890",
    });
    expect(DataService.wasRecentlyPostedX(accountId, 5001)).toBe(true);
    expect(DataService.claimXAttempt(attempt)).toBeNull();

    const forcedId = DataService.claimXAttempt(attempt, { force: true });
    expect(forcedId).toBeTruthy();
    DataService.markXPostFailed(forcedId, "cleanup");

    expect(() =>
      DataService.claimXAttempt({
        accountId,
        listingId: 5002,
        text: "Test",
        scheduleId: 99999,
      }),
    ).toThrow();

    expect(DataService.listXPosts({ accountId }).length).toBeGreaterThanOrEqual(3);
  });

  test("tracks X searches, dedupes results, sorts by buyer_score, and interrupts running", () => {
    const searchId = DataService.createXSearch(accountId, "cari motor beat berau");
    expect(searchId).toBeTruthy();

    const inserted = DataService.saveXSearchResults(searchId, [
      {
        postUrl: "https://x.com/user1/status/1001",
        author: "user1",
        text: "Cari motor Beat bekas area Berau",
        matchedKeywords: ["cari motor", "berau"],
        buyerScore: 85,
      },
      {
        postUrl: "https://x.com/user1/status/1001",
        author: "user1",
        text: "Duplikat URL harus diabaikan",
        matchedKeywords: ["cari motor"],
        buyerScore: 10,
      },
      {
        postUrl: "https://x.com/user2/status/1002",
        author: "user2",
        text: "Butuh Vario 125 cepat hari ini",
        matchedKeywords: "butuh, vario",
        buyerScore: 95,
      },
    ]);
    expect(inserted).toBe(2);

    const results = DataService.getXSearchResults(searchId);
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      post_url: "https://x.com/user2/status/1002",
      buyer_score: 95,
    });
    expect(results[1]).toMatchObject({
      post_url: "https://x.com/user1/status/1001",
      matched_keywords: "cari motor, berau",
      buyer_score: 85,
    });

    expect(DataService.finishXSearch(searchId, { status: "completed" })).toBe(true);
    expect(DataService.finishXSearch(searchId, { status: "failed" })).toBe(false);

    const danglingId = DataService.createXSearch({ accountId, query: "beli vario" });
    expect(DataService.interruptXSearches()).toBe(1);
    const searches = DataService.listXSearches({ accountId });
    expect(searches.find((row) => row.id === searchId)).toMatchObject({
      status: "completed",
      result_count: 2,
    });
    expect(searches.find((row) => row.id === danglingId).status).toBe("failed");
  });

  test("prevents double-replying to the same tweet across hashes while allowing other accounts", () => {
    const tweetUrl = "https://x.com/buyer99/status/777777";
    expect(DataService.reserveXReply(accountId, tweetUrl, "hash-a", "Ready kak, DM ya")).toBe(true);
    // Same hash blocked
    expect(DataService.reserveXReply(accountId, tweetUrl, "hash-a", "Ready kak, DM ya")).toBe(
      false,
    );
    // Different hash on same account+tweet ALSO blocked while unverified
    expect(DataService.reserveXReply(accountId, tweetUrl, "hash-b", "Beda teks")).toBe(false);
    // Another account can still reserve the same tweet
    expect(DataService.reserveXReply("x_other", tweetUrl, "hash-a", "Ready kak")).toBe(true);
    expect(DataService.deleteXReplyAttempt("x_other", tweetUrl, "hash-a")).toBe(true);

    // Mark submitted
    expect(
      DataService.updateXReplyAttempt(accountId, tweetUrl, "hash-a", {
        status: "submitted",
        replyUrl: "https://x.com/motor_berau_1/status/888888",
      }),
    ).toBe(true);
    // Submitted cannot be deleted or re-reserved with a different hash
    expect(DataService.deleteXReplyAttempt(accountId, tweetUrl, "hash-a")).toBe(false);
    expect(DataService.reserveXReply(accountId, tweetUrl, "hash-c", "Reply ketiga")).toBe(false);

    // Failed reply can be retried
    const retryTweet = "https://x.com/buyer99/status/777778";
    expect(DataService.reserveXReply(accountId, retryTweet, "hash-fail", "Coba 1")).toBe(true);
    expect(
      DataService.updateXReplyAttempt(accountId, retryTweet, "hash-fail", {
        status: "failed",
        error: "timeout",
      }),
    ).toBe(true);
    expect(DataService.reserveXReply(accountId, retryTweet, "hash-fail", "Coba 2")).toBe(true);

    expect(DataService.listXReplies({ accountId }).length).toBeGreaterThanOrEqual(2);
  });

  test("manages X schedules lifecycle including claim, reconcile, cancel, missed, and interrupt", () => {
    const schedId = DataService.createXSchedule({
      accountId,
      listingId: 6001,
      text: "Honda Scoopy 2023",
      scheduledAt: "2020-01-01 00:00:00",
      expectedHash: "hash-sched-1",
    });
    expect(schedId).toBeTruthy();
    expect(
      DataService.createXSchedule({
        accountId,
        listingId: 6001,
        text: "Duplikat",
        scheduledAt: "2020-01-01 00:00:00",
        expectedHash: "hash-sched-1",
      }),
    ).toBeNull();

    expect(DataService.getDueXSchedules().some((row) => row.id === schedId)).toBe(true);
    expect(DataService.claimXSchedule(schedId)).toBe(true);
    expect(DataService.claimXSchedule(schedId)).toBe(false);

    const postId = DataService.claimXAttempt({
      accountId,
      listingId: 6001,
      text: "Honda Scoopy 2023",
      scheduleId: schedId,
    });
    expect(postId).toBeTruthy();
    expect(DataService.finishXSchedule(schedId, "unverified", "cek manual")).toBe(true);

    DataService.markXPost(postId, {
      status: "published",
      postUrl: "https://x.com/motor_berau_1/status/9001",
    });
    expect(DataService.reconcileXSchedules()).toBe(1);
    expect(DataService.getXSchedule(schedId)).toMatchObject({
      status: "published",
      post_url: "https://x.com/motor_berau_1/status/9001",
    });

    const cancelId = DataService.createXSchedule({
      accountId,
      listingId: 6002,
      text: "Future",
      scheduledAt: "2099-01-01 00:00:00",
      expectedHash: "hash-future",
    });
    expect(DataService.cancelXSchedule(cancelId)).toBe(true);
    expect(DataService.cancelXSchedule(cancelId)).toBe(false);

    const missedId = DataService.createXSchedule({
      accountId,
      listingId: 6003,
      text: "Overdue",
      scheduledAt: "2020-01-01 00:00:00",
      expectedHash: "hash-missed",
    });
    expect(DataService.markMissedXSchedules({ onStartup: true })).toBeGreaterThanOrEqual(1);
    expect(DataService.getXSchedule(missedId).status).toBe("missed");

    const runningId = DataService.createXSchedule({
      accountId,
      listingId: 6004,
      text: "Interrupt me",
      scheduledAt: "2020-01-01 00:00:00",
      expectedHash: "hash-int",
    });
    expect(DataService.claimXSchedule(runningId)).toBe(true);
    expect(DataService.interruptXSchedules()).toBe(1);
    expect(DataService.getXSchedule(runningId).status).toBe("unverified");

    expect(DataService.listXSchedules(accountId).length).toBeGreaterThanOrEqual(4);
  });

  test("manages X DM attempts, threads, messages, and accountId-scoped followups", () => {
    const href = "https://x.com/messages/123456-789012";
    expect(DataService.reserveXDm(accountId, href, "dm-hash-1")).toBe(true);
    expect(DataService.reserveXDm(accountId, href, "dm-hash-1")).toBe(false);
    expect(DataService.hasXDmAttempt(accountId, "dm-hash-1")).toBe(true);
    expect(DataService.updateXDmAttempt(accountId, href, "dm-hash-1", "submitted")).toBe(true);
    expect(DataService.deleteXDmAttempt(accountId, href, "dm-hash-1")).toBe(false);

    expect(DataService.reserveXDm(accountId, href, "dm-hash-2")).toBe(true);
    expect(DataService.deleteXDmAttempt(accountId, href, "dm-hash-2")).toBe(true);
    expect(DataService.hasXDmAttempt(accountId, "dm-hash-2")).toBe(false);

    const key = DataService.upsertXDmThread({
      accountId,
      username: "Display Name",
      href: "https://twitter.com/messages/123456-789012/",
      lastMessage: "halo",
      source: "requests",
    });
    const sameKey = DataService.upsertXDmThread({
      accountId,
      username: "@buyer_x",
      href,
      source: "inbox",
      overwriteUsername: true,
    });
    expect(sameKey).toBe(key);

    expect(DataService.getXDmThreadByUsername(accountId, "BUYER_X")).toMatchObject({
      ambiguous: false,
      thread: { key },
    });

    const provisionalId = DataService.addXDmMessage(key, "bot", "Halo kak masih minat?", {
      directionVerified: false,
    });
    const reconciledId = DataService.addXDmMessage(key, "bot", "Halo kak masih minat?", {
      messageId: "x-msg-1",
      directionVerified: true,
    });
    expect(reconciledId).toBe(provisionalId);
    expect(
      DataService.addXDmMessage(key, "bot", "Halo kak masih minat?", {
        messageId: "x-msg-1",
        directionVerified: true,
      }),
    ).toBeNull();
    expect(DataService.getXDmMessages(key)).toHaveLength(1);
    expect(DataService.getXDmMessages(key, { limit: 10 })).toHaveLength(1);

    const otherKey = DataService.upsertXDmThread({
      accountId: "x_scope_b",
      username: "buyer_b",
      href: "https://x.com/messages/999000-111222",
    });
    DataService.addXDmMessage(otherKey, "bot", "Halo dari akun B", {
      messageId: "x-msg-b1",
      directionVerified: true,
    });

    db.prepare(
      "UPDATE x_dm_threads SET last_activity_at = datetime('now', '-4 days') WHERE key IN (?, ?)",
    ).run(key, otherKey);

    const onlyFirst = DataService.getXDmFollowupCandidates({ accountId, limit: 10 });
    expect(onlyFirst.map((row) => row.key)).toEqual([key]);

    const onlySecond = DataService.getXDmFollowupCandidates({
      accountId: "x_scope_b",
      limit: 10,
    });
    expect(onlySecond.map((row) => row.key)).toEqual([otherKey]);

    expect(DataService.touchXDmFollowupSkip(key)).toBe(true);
    expect(DataService.getXDmFollowupCandidates({ accountId, limit: 10 })).toEqual([]);

    expect(DataService.bumpXDmFollowup(otherKey)).toBe(true);
    expect(DataService.getXDmFollowupCandidates({ accountId: "x_scope_b", limit: 10 })).toEqual([]);

    expect(DataService.listXDmThreads({ accountId })).toHaveLength(1);

    expect(() =>
      DataService.upsertXDmThread({
        accountId,
        username: "buyer",
        href: "https://x.com/messages/compose",
      }),
    ).toThrow();
    expect(() =>
      DataService.upsertXDmThread({
        accountId,
        username: "buyer",
        href: "https://x.com/messages/ab",
      }),
    ).toThrow();
  });
});
