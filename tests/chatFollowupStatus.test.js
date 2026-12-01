jest.mock("../src/web/services/dataService", () => ({
  getAccounts: jest.fn(),
  getFollowupCandidates: jest.fn(),
  bumpFollowup: jest.fn(),
  addMessage: jest.fn(),
}));
jest.mock("../src/core/bot", () => jest.fn());
const Data = require("../src/web/services/dataService");
const Bot = require("../src/core/bot");
const Controller = require("../src/web/controllers/ChatController");

beforeEach(() => jest.resetAllMocks());

function fixture(results) {
  Data.getAccounts.mockResolvedValue([
    { id: "akun_1", linked: true, isActive: true, profile: "profiles/akun_1" },
    { id: "akun_2", linked: true, isActive: true, profile: "profiles/akun_2" },
  ]);
  Data.getFollowupCandidates.mockReturnValue([{ key: "thread-1" }]);
  const bot = {
    init: jest.fn(),
    close: jest.fn().mockResolvedValue(),
    followUpThreads: jest.fn().mockResolvedValue(results),
  };
  Bot.mockImplementation(() => bot);
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  return { bot, res };
}

test("follow-up counts observed submissions without inventing delivered messages", async () => {
  const results = [{ key: "thread-1", status: "submitted", reply: "Halo" }];
  const { res } = fixture(results);
  await Controller.runFollowup({ body: { accountId: "akun_1" } }, res);
  expect(Data.bumpFollowup).toHaveBeenCalledWith("thread-1");
  expect(Data.addMessage).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith({
    success: true,
    uncertain: false,
    results: [{ account: "akun_1", ...results[0] }],
    skipped: [],
  });
});

test("ambiguous follow-up stops later accounts but preserves earlier submission accounting", async () => {
  const results = [
    { key: "thread-1", status: "submitted" },
    { key: "thread-2", status: "unverified" },
  ];
  const { bot, res } = fixture(results);
  await Controller.runFollowup({ body: {} }, res);
  expect(bot.followUpThreads).toHaveBeenCalledTimes(1);
  expect(bot.close).toHaveBeenCalledTimes(1);
  expect(Data.bumpFollowup).toHaveBeenCalledTimes(1);
  expect(Data.bumpFollowup).toHaveBeenCalledWith("thread-1");
  expect(res.json).toHaveBeenCalledWith(
    expect.objectContaining({ success: false, uncertain: true }),
  );
});
