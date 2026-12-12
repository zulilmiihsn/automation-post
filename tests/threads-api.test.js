jest.mock("../src/web/services/queueService", () => {
  const startThreads = jest.fn();
  const startThreadsLogin = jest.fn();
  return {
    _startThreads: startThreads,
    _startThreadsLogin: startThreadsLogin,
    getQueue: jest.fn(() => ({ startThreads, startThreadsLogin })),
    getRunningModes: jest.fn(() => []),
    isAnyRunning: jest.fn(() => false),
  };
});

jest.mock("../src/web/services/dataService", () => ({
  getThreadsAccounts: jest.fn(),
  updateThreadsAccount: jest.fn(),
}));
jest.mock("../src/core/browserManager", () => jest.fn());
jest.mock("../src/services/aiService", () => ({}));

const ApiController = require("../src/web/controllers/AutomationController");
const QueueService = require("../src/web/services/queueService");
const DataService = require("../src/web/services/dataService");
const startThreads = QueueService._startThreads;
const startThreadsLogin = QueueService._startThreadsLogin;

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
    startThreadsLogin.mockReturnValue(true);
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

  test("starts a bounded Threads post run", async () => {
    const req = {
      body: {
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

  test("rejects invalid topics before starting the queue", async () => {
    const res = createResponse();
    await ApiController.runThreads({ body: { topic: "bad\nvalue" } }, res);
    expect(res.statusCode).toBe(400);
    expect(startThreads).not.toHaveBeenCalled();
  });

  test("rejects Threads while another queue is running", async () => {
    QueueService.isAnyRunning.mockReturnValue(true);
    const res = createResponse();

    await ApiController.runThreads({ body: {} }, res);

    expect(res.statusCode).toBe(400);
    expect(startThreads).not.toHaveBeenCalled();
  });

  test("opens the manual Threads login flow", async () => {
    const res = createResponse();

    await ApiController.loginThreads({ body: {} }, res);

    expect(res.statusCode).toBe(200);
    expect(startThreadsLogin).toHaveBeenCalledWith({
      accountId: "threads_1",
      profileDir: "profiles/threads_accounts/threads_1",
      accountName: "Threads Utama",
    });
  });
});
