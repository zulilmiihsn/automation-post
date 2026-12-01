jest.mock("../src/web/services/dataService", () => ({
  getThreadsAccount: jest.fn(),
  getListings: jest.fn(),
  createThreadsSchedule: jest.fn(),
}));
jest.mock("../src/web/services/queueService", () => ({}));
jest.mock("../src/services/threadsContent", () => ({
  selectListingsForThreads: jest.fn(),
  getThreadsContentFingerprint: jest.fn(),
  buildThreadsText: jest.fn(),
  resolveThreadsImage: jest.fn(),
}));
const DataService = require("../src/web/services/dataService");
const content = require("../src/services/threadsContent");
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

describe("Threads scheduling API", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(Date, "now").mockReturnValue(Date.parse("2030-01-01T00:00:00Z"));
    DataService.getThreadsAccount.mockReturnValue({ linked: true, is_active: true });
    DataService.getListings.mockResolvedValue([{ id: 7 }]);
    content.selectListingsForThreads.mockReturnValue([{ id: 7 }]);
    content.getThreadsContentFingerprint.mockReturnValue("hash");
    DataService.createThreadsSchedule.mockReturnValue(12);
  });
  afterEach(() => jest.restoreAllMocks());
  test("converts WITA to UTC and saves verified preview", async () => {
    const res = response();
    await Controller.createSchedule(
      {
        body: {
          accountId: "threads_1",
          listingId: 7,
          scheduledLocal: "2030-01-02T09:30",
          topic: " Berau ",
          previewHash: "hash",
        },
      },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(DataService.createThreadsSchedule).toHaveBeenCalledWith({
      accountId: "threads_1",
      listingId: 7,
      scheduledAt: "2030-01-02 01:30:00",
      topic: "Berau",
      expectedHash: "hash",
    });
  });
  test("rejects modified content and invalid dates", async () => {
    const a = response();
    await Controller.createSchedule(
      {
        body: {
          accountId: "threads_1",
          listingId: 7,
          scheduledLocal: "2030-01-02T09:30",
          previewHash: "old",
        },
      },
      a,
    );
    expect(a.statusCode).toBe(409);
    const b = response();
    await Controller.createSchedule(
      {
        body: {
          accountId: "threads_1",
          listingId: 7,
          scheduledLocal: "2030-02-30T09:30",
          previewHash: "hash",
        },
      },
      b,
    );
    expect(b.statusCode).toBe(400);
    expect(DataService.createThreadsSchedule).not.toHaveBeenCalled();
  });
});
