process.env.NODE_ENV = "test";
const DataService = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");

describe("Threads scheduled attempts", () => {
  const accountId = `schedule_test_${process.pid}_${Date.now()}`;
  afterAll(() => {
    db.prepare("DELETE FROM threads_schedules WHERE account_id = ?").run(accountId);
    db.prepare("DELETE FROM threads_posts WHERE account_id = ?").run(accountId);
  });
  test("claims due schedules once and links an attempt atomically", () => {
    const scheduleId = DataService.createThreadsSchedule({
      accountId,
      listingId: 771,
      topic: "Berau",
      scheduledAt: "2000-01-01 00:00:00",
      expectedHash: "hash",
    });
    expect(
      DataService.createThreadsSchedule({
        accountId,
        listingId: 771,
        topic: "",
        scheduledAt: "2100-01-01 00:00:00",
        expectedHash: "hash",
      }),
    ).toBeNull();
    expect(DataService.claimThreadsSchedule(scheduleId)).toBe(true);
    expect(DataService.claimThreadsSchedule(scheduleId)).toBe(false);
    expect(DataService.cancelThreadsSchedule(scheduleId)).toBe(false);
    expect(() =>
      DataService.claimThreadsAttempt({ accountId, listingId: 772, text: "wrong", scheduleId }),
    ).toThrow();
    const attemptId = DataService.claimThreadsAttempt({
      accountId,
      listingId: 771,
      text: "test",
      scheduleId,
    });
    expect(DataService.getThreadsSchedule(scheduleId).attempt_id).toBe(attemptId);
    DataService.markThreadsPost(attemptId, { status: "unverified" });
    DataService.finishThreadsSchedule(scheduleId, "unverified");
    expect(DataService.resolveThreadsPost(attemptId, { status: "failed" })).toBe(true);
    expect(DataService.getThreadsSchedule(scheduleId).status).toBe("failed");
  });
  test("marks past schedules missed on startup without launching them", () => {
    const id = DataService.createThreadsSchedule({
      accountId,
      listingId: 773,
      topic: "",
      scheduledAt: "2000-01-01 00:00:00",
      expectedHash: "hash",
    });
    DataService.markMissedThreadsSchedules({ onStartup: true });
    expect(DataService.getThreadsSchedule(id).status).toBe("missed");
    expect(DataService.claimThreadsSchedule(id)).toBe(false);
  });
  test("cancellation is conditional and prevents claim", () => {
    const id = DataService.createThreadsSchedule({
      accountId,
      listingId: 772,
      topic: "",
      scheduledAt: "2100-01-01 00:00:00",
      expectedHash: "hash",
    });
    expect(DataService.cancelThreadsSchedule(id)).toBe(true);
    expect(DataService.cancelThreadsSchedule(id)).toBe(false);
    expect(DataService.claimThreadsSchedule(id)).toBe(false);
  });
});
