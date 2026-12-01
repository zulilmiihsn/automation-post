jest.mock("../src/web/services/dataService", () => ({
  getThreadsPost: jest.fn(),
  getThreadsReplies: jest.fn(),
  setThreadsReplyHandled: jest.fn(),
}));
jest.mock("../src/web/services/queueService", () => ({
  isAnyRunning: jest.fn(),
  getQueue: jest.fn(),
}));
const data = require("../src/web/services/dataService");
const queues = require("../src/web/services/queueService");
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
beforeEach(() => {
  jest.clearAllMocks();
  data.getThreadsPost.mockReturnValue({
    id: 4,
    status: "published",
    post_url: "https://www.threads.com/@account/post/ABC",
  });
  queues.isAnyRunning.mockReturnValue(false);
  queues.getQueue.mockReturnValue({ startThreadsReplySync: jest.fn(() => true) });
});
test("starts a read-only scan only for a verified post", () => {
  const res = response();
  Controller.syncReplies({ params: { id: "4" } }, res);
  expect(res.statusCode).toBe(200);
  expect(queues.getQueue().startThreadsReplySync).toHaveBeenCalledWith(4);
  data.getThreadsPost.mockReturnValue({
    status: "unverified",
    post_url: "https://www.threads.com/@account/post/ABC",
  });
  const rejected = response();
  Controller.syncReplies({ params: { id: "4" } }, rejected);
  expect(rejected.statusCode).toBe(400);
});
test("rejects nonboolean handled updates", () => {
  const res = response();
  Controller.markReply({ params: { id: "1" }, body: { handled: "true" } }, res);
  expect(res.statusCode).toBe(400);
  expect(data.setThreadsReplyHandled).not.toHaveBeenCalled();
});
