process.env.NODE_ENV = "test";

jest.mock("../src/web/services/database", () => {
  const Database = require("better-sqlite3");
  const db = new Database(":memory:");
  db.pragma("foreign_keys = ON");
  return { db };
});

const DataService = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");

describe("Threads DM store", () => {
  const href = "https://www.threads.com/messages/t/42";

  afterAll(() => {
    db.close();
  });

  test("upserts one thread per URL and dedupes messages by id", () => {
    const key = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "buyer123",
      href,
      lastMessage: "halo",
    });
    const again = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "buyer123",
      href: `${href}/`,
      lastMessage: "halo lagi",
    });
    expect(again).toBe(key);

    const first = DataService.addThreadsDmMessage(key, "human", "halo", {
      messageId: "m1",
      directionVerified: true,
    });
    expect(first).toBeTruthy();
    expect(
      DataService.addThreadsDmMessage(key, "human", "halo", {
        messageId: "m1",
        directionVerified: true,
      }),
    ).toBeNull();

    const rows = DataService.getThreadsDmMessages(key);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ sender: "human", text: "halo", direction_verified: true });

    const listed = DataService.listThreadsDmThreads({ accountId: "threads" });
    expect(listed.some((row) => row.key === key && row.last_direction === "in")).toBe(true);
  });

  test("blocks only the same incoming hash, allows a different hash after submitted", () => {
    expect(DataService.reserveThreadsDm("threads", href, "hash1")).toBe(true);
    expect(DataService.reserveThreadsDm("threads", href, "hash1")).toBe(false);
    expect(DataService.updateThreadsDmAttempt("threads", href, "hash1", "submitted")).toBe(true);
    expect(DataService.reserveThreadsDm("threads", href, "hash1")).toBe(false);
    expect(DataService.reserveThreadsDm("threads", href, "hash2")).toBe(true);
    expect(DataService.reserveThreadsDm("threads", href, "hash2")).toBe(false);
  });

  test("follow-up candidate appears for bot message with old last_activity_at", () => {
    const followupKey = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "buyerfollowup",
      href: "https://www.threads.com/messages/t/43",
    });
    DataService.addThreadsDmMessage(followupKey, "bot", "masih berminat?", {
      messageId: "mf1",
      directionVerified: true,
    });
    const before = db.prepare("SELECT * FROM threads_dm_threads WHERE key = ?").get(followupKey);
    expect(before.last_direction).toBe("out");
    expect(before.last_activity_at).toBeTruthy();
    expect(
      DataService.getThreadsDmFollowupCandidates().some((row) => row.key === followupKey),
    ).toBe(false);

    db.prepare(
      "UPDATE threads_dm_threads SET last_activity_at = datetime('now', '-4 days') WHERE key = ?",
    ).run(followupKey);
    expect(
      DataService.getThreadsDmFollowupCandidates().some((row) => row.key === followupKey),
    ).toBe(true);
  });

  test("sync refresh via upsert does not clear eligibility activity time", () => {
    const syncKey = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "buyersync",
      href: "https://www.threads.com/messages/t/44",
    });
    DataService.addThreadsDmMessage(syncKey, "bot", "halo dari bot", {
      messageId: "msync1",
      directionVerified: true,
    });
    db.prepare(
      "UPDATE threads_dm_threads SET last_activity_at = datetime('now', '-4 days') WHERE key = ?",
    ).run(syncKey);
    const activityBefore = db
      .prepare("SELECT last_activity_at FROM threads_dm_threads WHERE key = ?")
      .get(syncKey).last_activity_at;
    expect(activityBefore).toBeTruthy();

    DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "buyersync",
      href: "https://www.threads.com/messages/t/44",
      lastMessage: "preview sync",
    });
    const row = db.prepare("SELECT * FROM threads_dm_threads WHERE key = ?").get(syncKey);
    expect(row.last_activity_at).toBe(activityBefore);
    expect(DataService.getThreadsDmFollowupCandidates().some((c) => c.key === syncKey)).toBe(true);
  });

  test("provisional sent row reconciles with later sync row instead of duplicating", () => {
    const syncKey = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "buyerprovisional",
      href: "https://www.threads.com/messages/t/45",
    });
    const provisionalId = DataService.addThreadsDmMessage(syncKey, "bot", "pesan terkirim", {
      directionVerified: false,
    });
    expect(provisionalId).toBeTruthy();
    expect(DataService.getThreadsDmMessages(syncKey)).toHaveLength(1);
    expect(DataService.getThreadsDmMessages(syncKey)[0].message_id).toBeNull();

    const reconciledId = DataService.addThreadsDmMessage(syncKey, "bot", "pesan terkirim", {
      messageId: "sync-m45",
      directionVerified: true,
    });
    expect(reconciledId).toBe(provisionalId);
    const rows = DataService.getThreadsDmMessages(syncKey);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      sender: "bot",
      text: "pesan terkirim",
      message_id: "sync-m45",
      direction_verified: true,
    });
    expect(
      DataService.addThreadsDmMessage(syncKey, "bot", "pesan terkirim", {
        messageId: "sync-m45",
        directionVerified: true,
      }),
    ).toBeNull();
    expect(DataService.getThreadsDmMessages(syncKey)).toHaveLength(1);
  });

  test("persists source and updates source and username on re-upsert", () => {
    const srcKey = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "Display Name",
      href: "https://www.threads.com/messages/t/46",
      source: "requests",
    });
    let row = db.prepare("SELECT * FROM threads_dm_threads WHERE key = ?").get(srcKey);
    expect(row.source).toBe("requests");
    expect(row.username).toBe("Display Name");

    const again = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "@CanonicalUser",
      href: "https://www.threads.com/messages/t/46",
      source: "inbox",
      overwriteUsername: true,
    });
    expect(again).toBe(srcKey);
    row = db.prepare("SELECT * FROM threads_dm_threads WHERE key = ?").get(srcKey);
    expect(row.source).toBe("inbox");
    expect(row.username).toBe("@CanonicalUser");

    const defaultKey = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "defaultsource",
      href: "https://www.threads.com/messages/t/47",
    });
    expect(
      db.prepare("SELECT source FROM threads_dm_threads WHERE key = ?").get(defaultKey).source,
    ).toBe("inbox");
  });

  test("getThreadsDmThreadByUsername matches case/@-insensitively and misses unknown", () => {
    const key = DataService.upsertThreadsDmThread({
      accountId: "threads-lookup",
      username: "@BuyerLookup",
      href: "https://www.threads.com/messages/t/48",
    });
    expect(
      DataService.getThreadsDmThreadByUsername("threads-lookup", "buyerlookup").thread?.key,
    ).toBe(key);
    expect(
      DataService.getThreadsDmThreadByUsername("threads-lookup", "@BUYERLOOKUP").thread?.key,
    ).toBe(key);
    expect(
      DataService.getThreadsDmThreadByUsername("threads-lookup", " @BuyerLookup ").thread?.key,
    ).toBe(key);
    expect(DataService.getThreadsDmThreadByUsername("threads-lookup", "buyerlookup")).toMatchObject(
      { ambiguous: false },
    );
    expect(DataService.getThreadsDmThreadByUsername("threads-lookup", "nope")).toEqual({
      thread: null,
      ambiguous: false,
    });
    expect(DataService.getThreadsDmThreadByUsername("other-account", "buyerlookup")).toEqual({
      thread: null,
      ambiguous: false,
    });
  });

  test("getThreadsDmThreadByUsername reports ambiguous when two rows match", () => {
    DataService.upsertThreadsDmThread({
      accountId: "threads-lookup",
      username: "@BuyerAmbiguous",
      href: "https://www.threads.com/messages/t/52",
    });
    DataService.upsertThreadsDmThread({
      accountId: "threads-lookup",
      username: "buyerambiguous",
      href: "https://www.threads.com/messages/t/53",
    });
    expect(DataService.getThreadsDmThreadByUsername("threads-lookup", "BUYERAMBIGUOUS")).toEqual({
      thread: null,
      ambiguous: true,
    });
  });

  test("re-upsert preserves stored username unless overwriteUsername is true with a valid handle", () => {
    const key = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "canonicalbuyer",
      href: "https://www.threads.com/messages/t/51",
      lastMessage: "halo",
    });
    const again = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "Display Name Buyer",
      href: "https://www.threads.com/messages/t/51",
      lastMessage: "halo lagi",
    });
    expect(again).toBe(key);
    let row = db.prepare("SELECT * FROM threads_dm_threads WHERE key = ?").get(key);
    expect(row.username).toBe("canonicalbuyer");
    expect(row.last_message).toBe("halo lagi");

    // Single-word display name matching handle syntax does NOT clobber without overwriteUsername: true
    DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "Budi",
      href: "https://www.threads.com/messages/t/51",
      lastMessage: "halo budi",
    });
    row = db.prepare("SELECT * FROM threads_dm_threads WHERE key = ?").get(key);
    expect(row.username).toBe("canonicalbuyer");
    expect(row.last_message).toBe("halo budi");

    // Multi-word display name never overwrites even when overwriteUsername: true
    DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "Budi Santoso",
      href: "https://www.threads.com/messages/t/51",
      overwriteUsername: true,
    });
    row = db.prepare("SELECT * FROM threads_dm_threads WHERE key = ?").get(key);
    expect(row.username).toBe("canonicalbuyer");

    DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "",
      href: "https://www.threads.com/messages/t/51",
      lastMessage: "halo lagi 2",
      overwriteUsername: true,
    });
    row = db.prepare("SELECT * FROM threads_dm_threads WHERE key = ?").get(key);
    expect(row.username).toBe("canonicalbuyer");

    DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "@NewCanonical",
      href: "https://www.threads.com/messages/t/51",
      overwriteUsername: true,
    });
    row = db.prepare("SELECT * FROM threads_dm_threads WHERE key = ?").get(key);
    expect(row.username).toBe("@NewCanonical");
  });

  test("hasThreadsDmAttempt matches hash across any thread URL", () => {
    const syntheticUrl = "https://www.threads.com/messages/new/@buyercross";
    expect(DataService.hasThreadsDmAttempt("threads", "hash-cross")).toBe(false);
    expect(DataService.reserveThreadsDm("threads", syntheticUrl, "hash-cross")).toBe(true);
    expect(DataService.hasThreadsDmAttempt("threads", "hash-cross")).toBe(true);
    expect(DataService.hasThreadsDmAttempt("other-account", "hash-cross")).toBe(false);
    expect(
      DataService.updateThreadsDmAttempt("threads", syntheticUrl, "hash-cross", "submitted"),
    ).toBe(true);
    expect(DataService.hasThreadsDmAttempt("threads", "hash-cross")).toBe(true);
  });

  test("deleteThreadsDmAttempt releases unverified but never submitted", () => {
    const url = "https://www.threads.com/messages/t/55";
    expect(DataService.reserveThreadsDm("threads", url, "hash-del-unverified")).toBe(true);
    expect(DataService.deleteThreadsDmAttempt("threads", url, "hash-del-unverified")).toBe(true);
    expect(DataService.hasThreadsDmAttempt("threads", "hash-del-unverified")).toBe(false);
    expect(DataService.deleteThreadsDmAttempt("threads", url, "hash-del-unverified")).toBe(false);

    expect(DataService.reserveThreadsDm("threads", url, "hash-del-submitted")).toBe(true);
    expect(
      DataService.updateThreadsDmAttempt("threads", url, "hash-del-submitted", "submitted"),
    ).toBe(true);
    expect(DataService.deleteThreadsDmAttempt("threads", url, "hash-del-submitted")).toBe(false);
    expect(DataService.hasThreadsDmAttempt("threads", "hash-del-submitted")).toBe(true);
  });

  test("fresh followup_skip_at excludes candidate until aged past 24h", () => {
    const key = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "buyerskip",
      href: "https://www.threads.com/messages/t/54",
    });
    DataService.addThreadsDmMessage(key, "bot", "follow up skip?", {
      messageId: "mskip1",
      directionVerified: true,
    });
    db.prepare(
      "UPDATE threads_dm_threads SET last_activity_at = datetime('now', '-4 days') WHERE key = ?",
    ).run(key);
    expect(
      DataService.getThreadsDmFollowupCandidates({ limit: 20 }).some((row) => row.key === key),
    ).toBe(true);

    expect(DataService.touchThreadsDmFollowupSkip(key)).toBe(true);
    const skipped = db
      .prepare("SELECT followup_skip_at FROM threads_dm_threads WHERE key = ?")
      .get(key);
    expect(skipped.followup_skip_at).toBeTruthy();
    expect(
      DataService.getThreadsDmFollowupCandidates({ limit: 20 }).some((row) => row.key === key),
    ).toBe(false);

    db.prepare(
      "UPDATE threads_dm_threads SET followup_skip_at = datetime('now', '-2 days') WHERE key = ?",
    ).run(key);
    expect(
      DataService.getThreadsDmFollowupCandidates({ limit: 20 }).some((row) => row.key === key),
    ).toBe(true);
  });

  test("stale followup_at does not override fresh last_activity_at for eligibility", () => {
    const key = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "buyerfresh",
      href: "https://www.threads.com/messages/t/49",
    });
    DataService.addThreadsDmMessage(key, "bot", "follow up?", {
      messageId: "mfresh1",
      directionVerified: true,
    });
    db.prepare(
      `UPDATE threads_dm_threads
       SET followup_at = datetime('now', '-4 days'),
           last_activity_at = datetime('now')
       WHERE key = ?`,
    ).run(key);
    expect(
      DataService.getThreadsDmFollowupCandidates({ limit: 20 }).some((row) => row.key === key),
    ).toBe(false);

    db.prepare(
      "UPDATE threads_dm_threads SET last_activity_at = datetime('now', '-4 days') WHERE key = ?",
    ).run(key);
    expect(
      DataService.getThreadsDmFollowupCandidates({ limit: 20 }).some((row) => row.key === key),
    ).toBe(true);
  });

  test("legacy bot direction becomes candidate after migration update", () => {
    const key = DataService.upsertThreadsDmThread({
      accountId: "threads",
      username: "buyerlegacy",
      href: "https://www.threads.com/messages/t/50",
    });
    DataService.addThreadsDmMessage(key, "bot", "legacy halo", {
      messageId: "mlegacy1",
      directionVerified: true,
    });
    db.prepare(
      `UPDATE threads_dm_threads
       SET last_direction = 'bot', followup_at = NULL,
           last_activity_at = datetime('now', '-4 days')
       WHERE key = ?`,
    ).run(key);
    expect(
      DataService.getThreadsDmFollowupCandidates({ limit: 20 }).some((row) => row.key === key),
    ).toBe(false);

    db.exec("UPDATE threads_dm_threads SET last_direction = 'out' WHERE last_direction = 'bot'");
    db.exec("UPDATE threads_dm_threads SET last_direction = 'in' WHERE last_direction = 'human'");
    expect(
      DataService.getThreadsDmFollowupCandidates({ limit: 20 }).some((row) => row.key === key),
    ).toBe(true);
  });

  test("getThreadsDmFollowupCandidates scopes strictly by accountId when provided", () => {
    const keyA = DataService.upsertThreadsDmThread({
      accountId: "threads-scope-a",
      username: "buyerscopea",
      href: "https://www.threads.com/messages/t/601",
    });
    const keyB = DataService.upsertThreadsDmThread({
      accountId: "threads-scope-b",
      username: "buyerscopeb",
      href: "https://www.threads.com/messages/t/602",
    });
    DataService.addThreadsDmMessage(keyA, "bot", "halo dari akun A", {
      messageId: "mscope-a",
      directionVerified: true,
    });
    DataService.addThreadsDmMessage(keyB, "bot", "halo dari akun B", {
      messageId: "mscope-b",
      directionVerified: true,
    });
    db.prepare(
      "UPDATE threads_dm_threads SET last_activity_at = datetime('now', '-4 days') WHERE key IN (?, ?)",
    ).run(keyA, keyB);

    const onlyA = DataService.getThreadsDmFollowupCandidates({
      limit: 20,
      accountId: "threads-scope-a",
    });
    expect(onlyA.map((row) => row.key)).toEqual([keyA]);

    const onlyB = DataService.getThreadsDmFollowupCandidates({
      limit: 20,
      accountId: "threads-scope-b",
    });
    expect(onlyB.map((row) => row.key)).toEqual([keyB]);

    const all = DataService.getThreadsDmFollowupCandidates({ limit: 50 }).map((row) => row.key);
    expect(all).toContain(keyA);
    expect(all).toContain(keyB);
  });

  test("rejects invalid thread identity", () => {
    expect(() =>
      DataService.upsertThreadsDmThread({
        accountId: "threads",
        username: "buyer123",
        href: "https://www.threads.com/messages/new",
      }),
    ).toThrow();
  });
});
