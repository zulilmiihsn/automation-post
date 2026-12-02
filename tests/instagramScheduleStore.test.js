process.env.NODE_ENV = "test";

const DataService = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");

describe("Instagram one-shot schedules", () => {
  const accountId = `instagram_schedule_test_${process.pid}`;
  const listingId = 987702;
  let scheduleId = null;

  afterAll(() => {
    db.prepare("DELETE FROM instagram_schedules WHERE account_id = ?").run(accountId);
  });

  test("creates, claims, and finishes a schedule without duplicate active rows", () => {
    const data = {
      accountId,
      listingId,
      caption: "Jual motor",
      scheduledAt: "2020-01-01 00:00:00",
      expectedHash: "hash-1",
    };
    scheduleId = DataService.createInstagramSchedule(data);
    expect(scheduleId).toBeTruthy();
    expect(DataService.createInstagramSchedule(data)).toBeNull();

    expect(DataService.claimInstagramSchedule(scheduleId)).toBe(true);
    expect(DataService.claimInstagramSchedule(scheduleId)).toBe(false);
    expect(DataService.getInstagramSchedule(scheduleId)).toMatchObject({
      status: "running",
      expected_hash: "hash-1",
    });

    expect(DataService.finishInstagramSchedule(scheduleId, "published")).toBe(true);
    expect(DataService.finishInstagramSchedule(scheduleId, "failed")).toBe(false);
  });

  test("marks overdue schedules as missed", () => {
    const id = DataService.createInstagramSchedule({
      accountId,
      listingId: 987703,
      caption: "Jual motor",
      scheduledAt: "2020-01-01 00:00:00",
      expectedHash: "hash-2",
    });
    expect(DataService.markMissedInstagramSchedules({ onStartup: true })).toBeGreaterThan(0);
    expect(DataService.getInstagramSchedule(id).status).toBe("missed");
  });
});
