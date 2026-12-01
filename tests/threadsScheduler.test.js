jest.mock("../src/web/services/dataService", () => ({
  reconcileThreadsSchedules: jest.fn(),
  markMissedThreadsSchedules: jest.fn(),
  getDueThreadsSchedules: jest.fn(),
  claimThreadsSchedule: jest.fn(),
  finishThreadsSchedule: jest.fn(),
  getThreadsAccount: jest.fn(),
  getThreadsSchedule: jest.fn(),
  interruptThreadsSchedules: jest.fn(),
}));
jest.mock("../src/web/services/queueService", () => ({
  isAnyRunning: jest.fn(),
  getQueue: jest.fn(),
}));
const data = require("../src/web/services/dataService");
const queues = require("../src/web/services/queueService");
const scheduler = require("../src/services/threadsScheduler");

describe("Threads scheduler", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    data.getDueThreadsSchedules.mockReturnValue([
      { id: 1, account_id: "threads_1", listing_id: 44, topic: "Berau" },
    ]);
    data.claimThreadsSchedule.mockReturnValue(true);
    data.getThreadsAccount.mockReturnValue({
      name: "Account",
      profile: "profiles/a",
      linked: true,
      is_active: true,
    });
    queues.isAnyRunning.mockReturnValue(false);
  });
  test("does not post if another automation is running", async () => {
    queues.isAnyRunning.mockReturnValue(true);
    await scheduler.tick();
    expect(data.finishThreadsSchedule).toHaveBeenCalledWith(1, "missed", expect.any(String));
    expect(queues.getQueue).not.toHaveBeenCalled();
  });
  test("passes schedule and topic, then uses attempt evidence rather than exit code", async () => {
    let done;
    const queue = {
      startThreads: jest.fn(() => true),
      once: jest.fn((_event, cb) => {
        done = cb;
      }),
    };
    queues.getQueue.mockReturnValue(queue);
    await scheduler.tick();
    expect(queue.startThreads).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleId: 1,
        topic: "Berau",
        listingIds: [44],
        accountId: "threads_1",
      }),
    );
    data.getThreadsSchedule.mockReturnValue({ attempt_status: "unverified" });
    done({ success: true });
    expect(data.finishThreadsSchedule).toHaveBeenCalledWith(1, "unverified", expect.any(String));
  });
});
