jest.mock("../src/web/services/dataService", () => ({
  getAccounts: jest.fn(),
  getFollowupCandidates: jest.fn(),
  bumpFollowup: jest.fn(),
  addMessage: jest.fn(),
  listThreads: jest.fn(),
  reserveChatReply: jest.fn(),
  updateChatReplyAttempt: jest.fn(),
}));
jest.mock("../src/core/bot", () => jest.fn());
jest.mock("../src/services/chatThread", () => ({
  ...jest.requireActual("../src/services/chatThread"),
  openThreadByBuyer: jest.fn(),
  readChatBubbles: jest.fn(),
  sendTextToThread: jest.fn(),
}));
const Data = require("../src/web/services/dataService");
const Bot = require("../src/core/bot");
const ChatThread = require("../src/services/chatThread");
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

test("follow-up bumps counter only when deliveryVerified is true without inventing delivered messages", async () => {
  const results = [{ key: "thread-1", status: "submitted", deliveryVerified: true, reply: "Halo" }];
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

test("ambiguous or submitted-without-verified follow-up halts across accounts with 409 and bumps only verified items", async () => {
  const results = [
    { key: "thread-1", status: "submitted", deliveryVerified: true },
    { key: "thread-2", status: "submitted", deliveryVerified: false },
  ];
  const { bot, res } = fixture(results);
  await Controller.runFollowup({ body: {} }, res);
  expect(bot.followUpThreads).toHaveBeenCalledTimes(1);
  expect(bot.close).toHaveBeenCalledTimes(1);
  expect(Data.bumpFollowup).toHaveBeenCalledTimes(1);
  expect(Data.bumpFollowup).toHaveBeenCalledWith("thread-1");
  expect(res.status).toHaveBeenCalledWith(409);
  expect(res.json).toHaveBeenCalledWith(
    expect.objectContaining({ success: false, uncertain: true }),
  );
});

test("explicit accountId on runFollowup, syncInbox, and sendMessage requires linked and active Facebook account", async () => {
  Data.getAccounts.mockResolvedValue([
    { id: "akun_inactive", linked: true, isActive: false, profile: "profiles/akun_inactive" },
  ]);
  const resFollowup = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await Controller.runFollowup({ body: { accountId: "akun_inactive" } }, resFollowup);
  expect(resFollowup.status).toHaveBeenCalledWith(400);
  expect(Bot).not.toHaveBeenCalled();

  const resSync = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await Controller.syncInbox({ body: { accountId: "akun_inactive" } }, resSync);
  expect(resSync.status).toHaveBeenCalledWith(400);
  expect(Bot).not.toHaveBeenCalled();

  Data.listThreads.mockReturnValue([
    {
      key: "akun_inactive::Buyer::Motor",
      account: "akun_inactive",
      buyer: "Buyer",
      topic: "Motor",
      href: "https://www.facebook.com/messages/t/123",
    },
  ]);
  const resSend = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await Controller.sendMessage(
    {
      body: { accountId: "akun_inactive", threadKey: "akun_inactive::Buyer::Motor", text: "Halo" },
    },
    resSend,
  );
  expect(resSend.status).toHaveBeenCalledWith(400);
  expect(Bot).not.toHaveBeenCalled();
});

test("manual sendMessage blocks before reserve when precheck bubbles contain duplicateText", async () => {
  Data.getAccounts.mockResolvedValue([
    { id: "akun_1", linked: true, isActive: true, profile: "profiles/akun_1", fbName: "Seller" },
  ]);
  Data.listThreads.mockReturnValue([
    {
      key: "akun_1::Buyer::Motor",
      account: "akun_1",
      buyer: "Buyer",
      topic: "Motor",
      href: "https://www.facebook.com/messages/t/123",
    },
  ]);
  const bot = {
    page: { url: () => "https://www.facebook.com/messages/t/123" },
    init: jest.fn().mockResolvedValue(),
    close: jest.fn().mockResolvedValue(),
  };
  Bot.mockImplementation(() => bot);
  ChatThread.openThreadByBuyer.mockResolvedValue(true);
  ChatThread.readChatBubbles.mockResolvedValue([
    {
      text: "Pesan duplikat",
      messageId: "mid.1",
      out: false,
      sys: false,
      directionVerified: true,
      duplicateText: true,
    },
  ]);
  ChatThread.sendTextToThread.mockImplementation(async (_page, _name, _text, opts) => {
    const allowed = await opts.beforeSubmit();
    if (!allowed) {
      const err = new Error("Percobaan balas chat diblokir");
      err.code = "CHAT_ATTEMPT_BLOCKED";
      throw err;
    }
    return { status: "submitted", deliveryVerified: true, messageId: "m1" };
  });

  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await Controller.sendMessage(
    { body: { accountId: "akun_1", threadKey: "akun_1::Buyer::Motor", text: "Halo kak" } },
    res,
  );
  expect(res.status).toHaveBeenCalledWith(409);
  expect(Data.reserveChatReply).not.toHaveBeenCalled();
});
