jest.mock("../src/web/services/queueService", () => ({ isAnyRunning: jest.fn(() => false) }));
jest.mock("../src/web/services/dataService", () => ({ resolveThreadsPost: jest.fn(() => true) }));
const QueueService = require("../src/web/services/queueService");
const DataService = require("../src/web/services/dataService");
const ThreadsController = require("../src/web/controllers/ThreadsController");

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

describe("Threads manual resolution", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    QueueService.isAnyRunning.mockReturnValue(false);
    DataService.resolveThreadsPost.mockReturnValue(true);
  });
  test("only accepts Threads post URLs for published", () => {
    const res = response();
    ThreadsController.resolvePost(
      {
        params: { id: "1" },
        body: { status: "published", postUrl: "https://threads.com.evil.test/@user/post/1" },
      },
      res,
    );
    expect(res.statusCode).toBe(400);
    expect(DataService.resolveThreadsPost).not.toHaveBeenCalled();
    const ok = response();
    ThreadsController.resolvePost(
      {
        params: { id: "1" },
        body: { status: "published", postUrl: "https://www.threads.com/@user/post/1?x=1" },
      },
      ok,
    );
    expect(ok.statusCode).toBe(200);
    expect(DataService.resolveThreadsPost).toHaveBeenCalledWith(1, {
      status: "published",
      postUrl: "https://www.threads.com/@user/post/1",
    });
  });
  test("rejects resolution while automation is running", () => {
    QueueService.isAnyRunning.mockReturnValue(true);
    const res = response();
    ThreadsController.resolvePost({ params: { id: "1" }, body: { status: "failed" } }, res);
    expect(res.statusCode).toBe(409);
    expect(DataService.resolveThreadsPost).not.toHaveBeenCalled();
  });
});
