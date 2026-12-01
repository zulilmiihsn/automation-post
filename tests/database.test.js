process.env.NODE_ENV = "test";
const DataService = require("../src/web/services/dataService");
const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs-extra");

describe("DataService (SQLite)", () => {
  // Gunakan database temporary untuk testing
  const TEST_DB_PATH = path.join(__dirname, "../data/test_database.sqlite");

  beforeAll(async () => {
    // Kita tidak bisa mengganti DB_PATH di dalam DataService dengan mudah tanpa refactor
    // Tapi kita bisa asumsikan DataService bekerja pada database.sqlite
    // Untuk amannya, kita test method-methodnya saja
  });

  test("reservasi master mencegah duplikat dan commit hanya memperbarui master", async () => {
    const id = await DataService.addListing({
      title: `Master test ${Date.now()}`,
      description: "Konten awal",
    });
    expect(DataService.reserveViralMaster(id, "account-a")).toBe(true);
    expect(DataService.reserveViralMaster(id, "account-b")).toBe(false);
    expect(DataService.hasViralMasterPending(id)).toBe(true);
    expect(
      DataService.commitViralMaster(id, "https://www.facebook.com/example/posts/123", { photo: 1 }),
    ).toBe(true);
    expect(DataService.hasViralMasterPending(id)).toBe(false);
    const listing = (await DataService.getListings()).find((item) => item.id === id);
    expect(listing.existingPostUrl).toBe("https://www.facebook.com/example/posts/123");
    expect(listing.description).toBe("Konten awal");
    expect(DataService.reserveViralMaster(id, "account-b")).toBe(false);
  });

  test("penyelesaian manual tanpa terminal tidak mengubah reservasi", async () => {
    const { spawnSync } = require("node:child_process");
    const id = await DataService.addListing({ title: `Manual pending ${Date.now()}` });
    expect(DataService.reserveViralMaster(id, "account-a")).toBe(true);
    const result = spawnSync(
      process.execPath,
      ["scripts/resolve-viral-master.js", String(id), "https://www.facebook.com/example/posts/123"],
      {
        cwd: path.join(__dirname, ".."),
        env: { ...process.env, NODE_ENV: "test" },
        encoding: "utf8",
      },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Konfirmasi interaktif diperlukan");
    expect(DataService.hasViralMasterPending(id)).toBe(true);
    expect(
      (await DataService.getListings()).find((item) => item.id === id).existingPostUrl,
    ).toBeFalsy();
  });

  test("URL master yang berubah saat publish tidak ditimpa dan hasil tetap dicatat", async () => {
    const id = await DataService.addListing({ title: `Konflik master ${Date.now()}` });
    expect(DataService.reserveViralMaster(id, "account-a")).toBe(true);
    const listing = (await DataService.getListings()).find((item) => item.id === id);
    await DataService.updateListingById(id, {
      ...listing,
      existingPostUrl: "https://www.facebook.com/a/posts/1",
    });
    expect(DataService.commitViralMaster(id, "https://www.facebook.com/b/posts/2", {})).toBe(false);
    expect(DataService.hasViralMasterPending(id)).toBe(true);
    expect((await DataService.getListings()).find((item) => item.id === id).existingPostUrl).toBe(
      "https://www.facebook.com/a/posts/1",
    );
  });

  test("reservasi viral atomik menghitung budget per grup dan menolak pengulangan", () => {
    const account = `viral-test-${Date.now()}-${Math.random()}`;
    const post = `post-${account}`;
    expect(DataService.reserveViralShare(account, post, "group-1", "Grup 1", 2)).toBe(true);
    expect(DataService.hasViralShareAttempt(post, "group-1")).toBe(true);
    expect(DataService.hasViralShareAttempt(post, "group-2")).toBe(false);
    expect(DataService.reserveViralShare(account, post, "group-1", "Grup 1", 2)).toBe(false);
    expect(DataService.reserveViralShare(`${account}-other`, post, "group-1", "Grup 1", 2)).toBe(
      false,
    );
    expect(DataService.getActionCount(account, "share")).toBe(1);
    expect(DataService.reserveViralShare(account, post, "group-2", "Grup 2", 2)).toBe(true);
    expect(DataService.reserveViralShare(account, post, "group-3", "Grup 3", 2)).toBe(false);
    expect(DataService.getActionCount(account, "share")).toBe(2);
  });

  test("reservasi komentar mencegah duplikat lintas akun dan menghitung budget", () => {
    const account = `comment-test-${Date.now()}-${Math.random()}`;
    const target = `https://www.facebook.com/test/posts/${Date.now()}`;
    expect(DataService.reserveCommentAttempt(account, target, 1001, 2)).toBe(true);
    expect(DataService.reserveCommentAttempt(`${account}-other`, target, 1001, 2)).toBe(false);
    expect(DataService.reserveCommentAttempt(account, target, 1002, 2)).toBe(true);
    expect(DataService.reserveCommentAttempt(account, target, 1003, 2)).toBe(false);
    expect(DataService.getActionCount(account, "comment")).toBe(2);
  });

  test("sinkronisasi tanpa href tidak menghapus link thread yang sudah tercatat", () => {
    const accountId = `chat-href-test-${Date.now()}-${Math.random()}`;
    const key = DataService.upsertThread({
      accountId,
      buyer: "Pembeli",
      topic: "Motor",
      href: "https://www.facebook.com/messages/t/123",
    });
    DataService.upsertThread({
      accountId,
      buyer: "Pembeli",
      topic: "Motor",
      lastMessage: "Pembaruan",
    });
    const thread = DataService.listThreads({ accountId }).find((item) => item.key === key);
    expect(thread.href).toBe("https://www.facebook.com/messages/t/123");
  });

  test("reservasi balasan chat mencegah pesan masuk yang sama dikirim ulang", () => {
    const account = `chat-reply-${Date.now()}-${Math.random()}`;
    const url = "https://www.facebook.com/messages/t/123";
    expect(DataService.reserveChatReply(account, url, "hash-1")).toBe(true);
    expect(DataService.reserveChatReply(account, url, "hash-1")).toBe(false);
    DataService.updateChatReplyAttempt(account, url, "hash-1", "submitted");
    expect(DataService.reserveChatReply(account, url, "hash-1")).toBe(false);
    expect(DataService.reserveChatReply(account, url, "hash-2")).toBe(false);
    const pending = DataService.getPendingChatReply(account, url);
    expect(pending.status).toBe("submitted");
    expect(
      DataService.confirmChatReply(account, url, "hash-1", "unverified", pending.started_at),
    ).toBe(false);
    expect(
      DataService.confirmChatReply(account, url, "hash-1", pending.status, pending.started_at),
    ).toBe(true);
    expect(DataService.updateChatReplyAttempt(account, url, "hash-1", "unverified")).toBe(false);
    expect(DataService.updateChatReplyAttempt(account, url, "hash-1", "submitted")).toBe(false);
    expect(DataService.updateChatReplyAttempt(account, url, "hash-1", "confirmed")).toBe(false);
    expect(DataService.updateChatReplyAttempt(account, url, "missing", "submitted")).toBe(false);
    expect(DataService.reserveChatReply(account, url, "hash-1")).toBe(false);
    expect(DataService.reserveChatReply(account, url, "hash-2")).toBe(true);
  });

  test("sinkronisasi menolak URL berbeda untuk kunci nama dan topik yang sama", () => {
    const accountId = `chat-conflict-${Date.now()}-${Math.random()}`;
    const thread = { accountId, buyer: "Pembeli", topic: "Motor" };
    const key = DataService.upsertThread({
      ...thread,
      href: "https://www.facebook.com/messages/t/123",
      lastMessage: "Asli",
    });
    expect(() =>
      DataService.upsertThread({
        ...thread,
        href: "https://www.facebook.com/messages/t/456",
        lastMessage: "Lain",
      }),
    ).toThrow("Konflik identitas thread");
    const saved = DataService.listThreads({ accountId }).find((item) => item.key === key);
    expect(saved.href).toBe("https://www.facebook.com/messages/t/123");
    expect(saved.last_message).toBe("Asli");
  });

  test("getListings should return an array", async () => {
    const listings = await DataService.getListings();
    expect(Array.isArray(listings)).toBe(true);
  });

  test("getAccounts should return an array", async () => {
    const accounts = await DataService.getAccounts();
    expect(Array.isArray(accounts)).toBe(true);
  });

  test("getAccounts should hide reserved internal profiles", async () => {
    const accounts = await DataService.getAccounts();
    expect(
      accounts.some((acc) => acc.id === "scraper_bot" || acc.profile === "profiles/scraper_bot"),
    ).toBe(false);
  });

  test("addListing should insert a new listing", async () => {
    const testListing = {
      title: "Test Item " + Date.now(),
      price: 1000,
      description: "Test description",
      isActive: true,
    };
    const id = await DataService.addListing(testListing);
    expect(id).toBeDefined();

    const listings = await DataService.getListings();
    const found = listings.find((l) => l.id === id);
    expect(found).toBeDefined();
    expect(found.title).toBe(testListing.title);
  });

  test("maxGroups default should be 20", async () => {
    const id = await DataService.addListing({ title: "Default Groups Test" });
    const listings = await DataService.getListings();
    const found = listings.find((l) => l.id === id);
    expect(found.maxGroups).toBe(20);
  });

  test("deleteListing should remove id from app_groups", async () => {
    const id = await DataService.addListing({ title: "Group Sync Test Listing" });
    const groupId = DataService.addGroup("Test Group Listing Sync", [], [id]);

    let groups = DataService.getGroups();
    let group = groups.find((g) => g.id === groupId);
    expect(group.listings).toContain(id);

    await DataService.deleteListing(id);

    groups = DataService.getGroups();
    group = groups.find((g) => g.id === groupId);
    expect(group.listings).not.toContain(id);

    DataService.deleteGroup(groupId);
  });

  test("deleteAccount should remove id from app_groups", async () => {
    const acc = await DataService.addAccount("Test Sync Acc");
    const groupId = DataService.addGroup("Test Group Acc Sync", [acc.id], []);

    let groups = DataService.getGroups();
    let group = groups.find((g) => g.id === groupId);
    expect(group.accounts).toContain(acc.id);

    await DataService.deleteAccount(acc.id);

    groups = DataService.getGroups();
    group = groups.find((g) => g.id === groupId);
    expect(group.accounts).not.toContain(acc.id);

    DataService.deleteGroup(groupId);
  });

  test("structured automation events appear in daily report details", () => {
    const reportDate = new Date().toISOString().slice(0, 10);
    const runId = `test-run-${Date.now()}`;
    DataService.startAutomationRun({ runId, mode: "marketplace" });
    DataService.updateAutomationRunScope(runId, { accountsCount: 2, listingsCount: 3 });
    const eventId = DataService.recordAutomationEvent({
      actionType: "marketplace_post",
      runId,
      mode: "marketplace",
      accountId: "test-account",
      listingId: 987654321,
      result: "success",
      message: "Test post succeeded",
      metadata: { listingTitle: "Test listing" },
    });
    const failedEventId = DataService.recordAutomationEvent({
      actionType: "listing_error",
      runId,
      mode: "marketplace",
      accountId: "test-account",
      listingId: 987654321,
      result: "failed",
      message: "Test listing failed",
    });
    DataService.finishAutomationRun({ runId, status: "completed", durationMs: 12500 });

    try {
      const detail = DataService.getDailyReportDetails(reportDate);
      expect(
        detail.events.some(
          (event) => event.id === eventId && event.action_type === "marketplace_post",
        ),
      ).toBe(true);
      expect(detail.summary.errorCount).toBeGreaterThanOrEqual(1);
      expect(detail.runs.some((run) => run.run_id === runId && run.status === "completed")).toBe(
        true,
      );
      expect(detail.runs.find((run) => run.run_id === runId).duration_ms).toBe(12500);
      const report = DataService.getDailyReports(30).find((row) => row.report_date === reportDate);
      expect(report.actual_posts).toBeGreaterThanOrEqual(1);
      expect(report.actual_actions).toBeGreaterThanOrEqual(1);
      expect(report.actual_errors).toBeGreaterThanOrEqual(1);
      expect(report.actual_runs).toBeGreaterThanOrEqual(1);
      expect(report.duration_ms).toBeGreaterThanOrEqual(12500);
    } finally {
      const testDb = new Database(TEST_DB_PATH);
      testDb
        .prepare("DELETE FROM automation_events WHERE id IN (?, ?)")
        .run(eventId, failedEventId);
      testDb.prepare("DELETE FROM automation_runs WHERE run_id = ?").run(runId);
      testDb.close();
    }
  });

  test("failed listing statuses can be reset to ready without deleting products", async () => {
    const listingId = await DataService.addListing({ title: `Reset Status Test ${Date.now()}` });
    try {
      DataService.updateListingStatus(listingId, "failed");
      const result = DataService.resetFailedListings();
      const listing = (await DataService.getListings()).find((item) => item.id === listingId);
      expect(result.changes).toBeGreaterThanOrEqual(1);
      expect(listing).toBeDefined();
      expect(listing.status).toBe("ready");
      expect(listing.last_posted).toBeNull();
    } finally {
      await DataService.deleteListing(listingId);
    }
  });
});
