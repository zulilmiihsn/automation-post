jest.mock("../src/web/services/dataService", () => ({}));
jest.mock("../src/web/services/queueService", () => ({
  isAnyRunning: jest.fn(),
  getQueue: jest.fn(),
}));
jest.mock("../src/web/services/threadsInteractionStore", () => ({
  listInteractions: jest.fn(),
  getInteraction: jest.fn(),
  recheckBlockedReason: jest.fn(),
  reserveInteractionCheck: jest.fn(),
  failInteractionCheck: jest.fn(),
}));
const store = require("../src/web/services/threadsInteractionStore");
const queue = require("../src/web/services/queueService");
const Controller = require("../src/web/controllers/ThreadsController");
function response() {
  return {
    statusCode: 200,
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
let worker;
beforeEach(() => {
  jest.resetAllMocks();
  worker = { startThreadsInteractionCheck: jest.fn(() => true), once: jest.fn() };
  queue.getQueue.mockReturnValue(worker);
  queue.isAnyRunning.mockReturnValue(false);
  store.getInteraction.mockReturnValue({ id: 7, account_id: "threads", status: "unverified" });
  store.recheckBlockedReason.mockReturnValue(null);
  store.reserveInteractionCheck.mockReturnValue(3);
  store.listInteractions.mockReturnValue({
    items: [],
    counts: { unverified: 0 },
    nextBeforeId: null,
  });
});
test("lists bounded history with validated filters and optional account scope", () => {
  let res = response();
  Controller.listInteractions({ query: {} }, res);
  expect(store.listInteractions).toHaveBeenCalledWith({
    accountId: null,
    status: null,
    beforeId: null,
    limit: 20,
  });
  res = response();
  Controller.listInteractions(
    { query: { accountId: "threads", status: "unverified", beforeId: "9", limit: "5" } },
    res,
  );
  expect(store.listInteractions).toHaveBeenLastCalledWith({
    accountId: "threads",
    status: "unverified",
    beforeId: 9,
    limit: 5,
  });
  for (const query of [
    { accountId: [] },
    { accountId: "" },
    { status: "bogus" },
    { status: ["verified"] },
    { beforeId: "-1" },
    { beforeId: "NaN" },
    { limit: "1.5" },
    { limit: "0" },
  ]) {
    res = response();
    Controller.listInteractions({ query }, res);
    expect(res.statusCode).toBe(400);
  }
});
test("starts exactly one read-only worker with the original account and check token", () => {
  const res = response();
  Controller.checkInteraction({ params: { id: "7" }, body: { accountId: "threads" } }, res);
  expect(res.statusCode).toBe(200);
  expect(res.body).toMatchObject({ id: 7, attempt: 3 });
  expect(worker.startThreadsInteractionCheck).toHaveBeenCalledWith(7, 3);
  expect(store.reserveInteractionCheck).toHaveBeenCalledWith(7, "threads");
  worker.once.mock.calls[0][1]();
  expect(store.failInteractionCheck).toHaveBeenCalledWith(7, 3, expect.any(String));
});
test("rejects cross-account requests, malformed IDs and missing account IDs", () => {
  let res = response();
  Controller.checkInteraction({ params: { id: "7" }, body: { accountId: "other" } }, res);
  expect(res.statusCode).toBe(404);
  for (const req of [
    { params: { id: "bad" }, body: { accountId: "threads" } },
    { params: { id: "7" }, body: {} },
    { params: { id: "7" }, body: { accountId: ["threads"] } },
  ]) {
    res = response();
    Controller.checkInteraction(req, res);
    expect(res.statusCode).toBe(400);
  }
  expect(store.reserveInteractionCheck).not.toHaveBeenCalled();
  expect(worker.startThreadsInteractionCheck).not.toHaveBeenCalled();
});
test("busy queues, incomplete evidence and racing duplicate requests cannot spawn a check", () => {
  const req = { params: { id: "7" }, body: { accountId: "threads" } };
  queue.isAnyRunning.mockReturnValue(true);
  let res = response();
  Controller.checkInteraction(req, res);
  expect(res.statusCode).toBe(409);
  queue.isAnyRunning.mockReturnValue(false);
  store.recheckBlockedReason.mockReturnValue("Missing sender");
  res = response();
  Controller.checkInteraction(req, res);
  expect(res.statusCode).toBe(409);
  store.recheckBlockedReason.mockReturnValue(null);
  store.reserveInteractionCheck.mockReturnValue(null);
  res = response();
  Controller.checkInteraction(req, res);
  expect(res.statusCode).toBe(409);
  expect(worker.startThreadsInteractionCheck).not.toHaveBeenCalled();
});
test("spawn failure marks only the exact reserved check as failed", () => {
  worker.startThreadsInteractionCheck.mockReturnValue(false);
  const res = response();
  Controller.checkInteraction({ params: { id: "7" }, body: { accountId: "threads" } }, res);
  expect(res.statusCode).toBe(409);
  expect(store.failInteractionCheck).toHaveBeenCalledWith(7, 3, "Pemeriksaan tidak dapat dimulai.");
});
