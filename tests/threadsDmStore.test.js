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
    expect(listed.some((row) => row.key === key && row.last_direction === "human")).toBe(true);
  });

  test("claims one attempt per thread and keeps submitted attempts blocked", () => {
    expect(DataService.reserveThreadsDm("threads", href, "hash1")).toBe(true);
    expect(DataService.reserveThreadsDm("threads", href, "hash1")).toBe(false);
    expect(DataService.updateThreadsDmAttempt("threads", href, "hash1", "submitted")).toBe(true);
    expect(DataService.reserveThreadsDm("threads", href, "hash2")).toBe(false);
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
