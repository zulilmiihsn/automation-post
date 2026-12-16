jest.mock("../src/web/services/queueService", () => {
  const startThreads = jest.fn();
  return {
    _startThreads: startThreads,
    getQueue: jest.fn(() => ({ startThreads })),
    getRunningModes: jest.fn(() => []),
    isAnyRunning: jest.fn(() => false),
  };
});

jest.mock("../src/web/services/dataService", () => ({
  getAccounts: jest.fn(),
  getAppConfig: jest.fn(),
  getThreadsAccounts: jest.fn(),
  updateThreadsAccount: jest.fn(),
}));
jest.mock("../src/core/browserManager", () => jest.fn());
jest.mock("../src/services/aiService", () => ({}));

const ApiController = require("../src/web/controllers/AutomationController");
const QueueService = require("../src/web/services/queueService");
const DataService = require("../src/web/services/dataService");
const startThreads = QueueService._startThreads;

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

describe("Threads API", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    QueueService.isAnyRunning.mockReturnValue(false);
    startThreads.mockReturnValue(true);
    DataService.getThreadsAccounts.mockResolvedValue([
      {
        id: "threads_1",
        name: "Threads Utama",
        profile: "profiles/threads_accounts/threads_1",
        linked: true,
        is_active: true,
      },
    ]);
    DataService.updateThreadsAccount.mockResolvedValue(true);
  });

  test("starts a bounded Threads post run with explicit accountId", async () => {
    const req = {
      body: {
        accountId: "threads_1",
        limit: 99,
        listingIds: ["4", "x", 2],
        headless: true,
        force: true,
        topic: " Berau ",
      },
    };
    const res = createResponse();

    await ApiController.runThreads(req, res);

    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(startThreads).toHaveBeenCalledWith({
      limit: 10,
      listingIds: [4, 2],
      accountId: "threads_1",
      profileDir: "profiles/threads_accounts/threads_1",
      accountName: "Threads Utama",
      headless: true,
      force: true,
      topic: "Berau",
    });
  });

  test("rejects missing, invalid, inactive, or unlinked accountId on runThreads", async () => {
    const missingRun = createResponse();
    await ApiController.runThreads({ body: {} }, missingRun);
    expect(missingRun.statusCode).toBe(400);

    DataService.getThreadsAccounts.mockResolvedValueOnce([
      { id: "threads_1", name: "Inactive", profile: "p1", linked: true, is_active: false },
    ]);
    const inactiveRun = createResponse();
    await ApiController.runThreads({ body: { accountId: "threads_1" } }, inactiveRun);
    expect(inactiveRun.statusCode).toBe(400);
    expect(startThreads).not.toHaveBeenCalled();
  });

  test("rejects invalid topics before starting the queue", async () => {
    const res = createResponse();
    await ApiController.runThreads({ body: { accountId: "threads_1", topic: "bad\nvalue" } }, res);
    expect(res.statusCode).toBe(400);
    expect(startThreads).not.toHaveBeenCalled();
  });

  test("rejects Threads while another queue is running", async () => {
    QueueService.isAnyRunning.mockReturnValue(true);
    const res = createResponse();

    await ApiController.runThreads({ body: { accountId: "threads_1" } }, res);

    expect(res.statusCode).toBe(400);
    expect(startThreads).not.toHaveBeenCalled();
  });

  test("removes duplicate loginThreads endpoint from AutomationController and gates runScraper on active+linked account", async () => {
    expect(ApiController.loginThreads).toBeUndefined();

    DataService.getAppConfig.mockReturnValueOnce({ scraper_account_id: "fb1" });
    DataService.getAccounts.mockResolvedValueOnce([
      { id: "fb1", name: "Inactive FB", profile: "p1", linked: true, isActive: false },
    ]);
    const inactiveRes = createResponse();
    await ApiController.runScraper(
      { body: { accountId: "fb1", targetUrl: "https://www.facebook.com/marketplace/item/123" } },
      inactiveRes,
    );
    expect(inactiveRes.statusCode).toBe(400);
  });

  test.each([undefined, "", false, null, 0, "invalid"])(
    "stopAutomation rejects missing or invalid mode %p with 400",
    async (mode) => {
      const res = createResponse();
      await ApiController.stopAutomation({ body: mode === undefined ? {} : { mode } }, res);
      expect(res.statusCode).toBe(400);
    },
  );
});
