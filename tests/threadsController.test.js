jest.mock("../src/web/services/dataService", () => ({
  getListings: jest.fn(),
  addThreadsAccount: jest.fn(),
  deleteThreadsAccount: jest.fn(),
  getThreadsAccount: jest.fn(),
  getThreadsAccounts: jest.fn(),
  updateThreadsAccount: jest.fn(),
}));

jest.mock("../src/web/services/queueService", () => {
  const startThreadsLogin = jest.fn();
  return {
    _startThreadsLogin: startThreadsLogin,
    getQueue: jest.fn(() => ({ startThreadsLogin })),
    isAnyRunning: jest.fn(() => false),
  };
});

const ThreadsController = require("../src/web/controllers/ThreadsController");
const DataService = require("../src/web/services/dataService");
const QueueService = require("../src/web/services/queueService");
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

test("listing preview includes the exact fixed promotional reply", async () => {
  const { LISTING_PROMO_REPLY } = require("../src/services/threadsContent");
  DataService.getListings.mockResolvedValueOnce([
    { id: 7, title: "Honda Beat", price: 15000000, isActive: true, photos: [] },
  ]);
  const res = createResponse();
  await ThreadsController.preview({ query: { listingId: "7" } }, res);
  expect(res.statusCode).toBe(200);
  expect(res.body).toMatchObject({ listingId: 7, promoReply: LISTING_PROMO_REPLY });
  expect(res.body.text).not.toContain("belimotorsah");
});

describe("Threads account controller", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    QueueService.isAnyRunning.mockReturnValue(false);
    startThreadsLogin.mockReturnValue(true);
    DataService.getThreadsAccounts.mockResolvedValue([]);
    DataService.getThreadsAccount.mockResolvedValue(null);
    DataService.addThreadsAccount.mockResolvedValue({ id: "threads_1", name: "Threads 1" });
    DataService.deleteThreadsAccount.mockResolvedValue(true);
    DataService.updateThreadsAccount.mockResolvedValue(true);
  });

  test("creates a Threads account", async () => {
    const res = createResponse();

    await ThreadsController.createAccount({ body: { name: "Threads 1" } }, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toMatchObject({ id: "threads_1", name: "Threads 1" });
  });

  test("starts login for the selected Threads account", async () => {
    DataService.getThreadsAccount.mockResolvedValue({
      id: "threads_1",
      name: "Threads 1",
      profile: "profiles/threads_accounts/threads_1",
      linked: false,
    });
    const res = createResponse();

    await ThreadsController.loginAccount({ params: { id: "threads_1" } }, res);

    expect(res.statusCode).toBe(200);
    expect(startThreadsLogin).toHaveBeenCalledWith({
      accountId: "threads_1",
      profileDir: "profiles/threads_accounts/threads_1",
      accountName: "Threads 1",
    });
  });

  test("refuses account login while another queue is running", async () => {
    QueueService.isAnyRunning.mockReturnValue(true);
    const res = createResponse();

    await ThreadsController.loginAccount({ params: { id: "threads_1" } }, res);

    expect(res.statusCode).toBe(409);
    expect(startThreadsLogin).not.toHaveBeenCalled();
  });

  test("deletes a Threads account and its profile", async () => {
    DataService.getThreadsAccount.mockResolvedValue({
      id: "threads_1",
      name: "Threads 1",
    });
    const res = createResponse();

    await ThreadsController.deleteAccount({ params: { id: "threads_1" } }, res);

    expect(res.statusCode).toBe(200);
    expect(DataService.deleteThreadsAccount).toHaveBeenCalledWith("threads_1");
  });
});
