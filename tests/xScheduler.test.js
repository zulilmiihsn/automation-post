jest.mock("../src/web/services/dataService", () => ({
  reconcileXSchedules: jest.fn(),
  markMissedXSchedules: jest.fn(),
  getDueXSchedules: jest.fn(),
  claimXSchedule: jest.fn(),
  finishXSchedule: jest.fn(),
  getXAccount: jest.fn(),
  getXSchedule: jest.fn(),
  interruptXSchedules: jest.fn(),
}));
jest.mock("../src/web/services/queueService", () => ({
  isAnyRunning: jest.fn(),
  getQueue: jest.fn(),
}));

const data = require("../src/web/services/dataService");
const queues = require("../src/web/services/queueService");
const scheduler = require("../src/services/xScheduler");

describe("X scheduler", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    data.getDueXSchedules.mockReturnValue([{ id: 11, account_id: "x_1", listing_id: 77 }]);
    data.claimXSchedule.mockReturnValue(true);
    data.getXAccount.mockReturnValue({
      id: "x_1",
      name: "X Utama",
      profile: "profiles/x_accounts/x_1",
      linked: true,
      is_active: true,
    });
    queues.isAnyRunning.mockReturnValue(false);
  });

  afterEach(() => {
    scheduler.stop();
  });

  test("marks schedule missed when another automation is running", async () => {
    queues.isAnyRunning.mockReturnValue(true);
    await scheduler.tick();
    expect(data.reconcileXSchedules).toHaveBeenCalledTimes(1);
    expect(data.markMissedXSchedules).toHaveBeenCalledTimes(1);
    expect(data.finishXSchedule).toHaveBeenCalledWith(11, "missed", expect.any(String));
    expect(queues.getQueue).not.toHaveBeenCalled();
  });

  test("marks schedule failed when X account is unlinked or inactive", async () => {
    data.getXAccount.mockReturnValue({ id: "x_1", linked: false, is_active: true });
    await scheduler.tick();
    expect(data.finishXSchedule).toHaveBeenCalledWith(11, "failed", expect.any(String));
    expect(queues.getQueue).not.toHaveBeenCalled();
  });

  test("starts queue x and finishes schedule from stored attempt status", async () => {
    let done;
    const queue = {
      startX: jest.fn(() => true),
      once: jest.fn((_event, cb) => {
        done = cb;
      }),
    };
    queues.getQueue.mockReturnValue(queue);

    await scheduler.tick();
    expect(queues.getQueue).toHaveBeenCalledWith("x");
    expect(queue.startX).toHaveBeenCalledWith({
      limit: 1,
      listingIds: [77],
      accountId: "x_1",
      profileDir: "profiles/x_accounts/x_1",
      accountName: "X Utama",
      scheduleId: 11,
    });

    data.getXSchedule.mockReturnValue({ attempt_status: "published" });
    done({ success: true });
    expect(data.finishXSchedule).toHaveBeenCalledWith(11, "published");

    data.finishXSchedule.mockClear();
    data.getXSchedule.mockReturnValue({ attempt_status: "unverified" });
    done({ success: true });
    expect(data.finishXSchedule).toHaveBeenCalledWith(11, "unverified", expect.any(String));

    data.finishXSchedule.mockClear();
    data.getXSchedule.mockReturnValue({ attempt_status: null });
    done({ success: true });
    expect(data.finishXSchedule).toHaveBeenCalledWith(11, "skipped", expect.any(String));
  });

  test("interrupts running schedules and marks startup missed on start()", () => {
    data.getDueXSchedules.mockReturnValue([]);
    scheduler.start();
    expect(data.interruptXSchedules).toHaveBeenCalledTimes(1);
    expect(data.markMissedXSchedules).toHaveBeenCalledWith({ onStartup: true });
    scheduler.stop();
  });
});
