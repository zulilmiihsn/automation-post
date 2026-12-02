jest.mock("../src/web/services/dataService", () => ({
  reconcileInstagramSchedules: jest.fn(),
  markMissedInstagramSchedules: jest.fn(),
  getDueInstagramSchedules: jest.fn(),
  claimInstagramSchedule: jest.fn(),
  finishInstagramSchedule: jest.fn(),
  getInstagramAccount: jest.fn(),
  getInstagramSchedule: jest.fn(),
  interruptInstagramSchedules: jest.fn(),
}));
jest.mock("../src/web/services/queueService", () => ({
  isAnyRunning: jest.fn(),
  getQueue: jest.fn(),
}));

const data = require("../src/web/services/dataService");
const queues = require("../src/web/services/queueService");
const scheduler = require("../src/services/instagramScheduler");

describe("Instagram scheduler", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    data.getDueInstagramSchedules.mockReturnValue([
      { id: 7, account_id: "instagram_1", listing_id: 44 },
    ]);
    data.claimInstagramSchedule.mockReturnValue(true);
    data.getInstagramAccount.mockReturnValue({
      id: "instagram_1",
      name: "IG",
      profile: "profiles/instagram_accounts/instagram_1",
      linked: true,
      is_active: true,
    });
    queues.isAnyRunning.mockReturnValue(false);
  });

  test("does not post while another automation is running", async () => {
    queues.isAnyRunning.mockReturnValue(true);
    await scheduler.tick();
    expect(data.finishInstagramSchedule).toHaveBeenCalledWith(7, "missed", expect.any(String));
    expect(queues.getQueue).not.toHaveBeenCalled();
  });

  test("uses stored attempt status when the queue finishes", async () => {
    let done;
    const queue = {
      startInstagram: jest.fn(() => true),
      once: jest.fn((_event, cb) => {
        done = cb;
      }),
    };
    queues.getQueue.mockReturnValue(queue);
    await scheduler.tick();
    expect(queue.startInstagram).toHaveBeenCalledWith(
      expect.objectContaining({ scheduleId: 7, listingIds: [44], accountId: "instagram_1" }),
    );
    data.getInstagramSchedule.mockReturnValue({ attempt_status: "unverified" });
    done({ success: true });
    expect(data.finishInstagramSchedule).toHaveBeenCalledWith(7, "unverified", expect.any(String));
  });
});
