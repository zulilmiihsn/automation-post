jest.mock("../src/web/services/dataService", () => ({
  listThreads: jest.fn(),
  getAccounts: jest.fn(),
  getMessages: jest.fn(),
  addMessage: jest.fn(),
}));
jest.mock("../src/core/bot", () => jest.fn());
jest.mock("../src/services/chatThread", () => ({
  ...jest.requireActual("../src/services/chatThread"),
  openThreadByBuyer: jest.fn(),
}));
const Data = require("../src/web/services/dataService");
const Bot = require("../src/core/bot");
const { openThreadByBuyer } = require("../src/services/chatThread");
const Controller = require("../src/web/controllers/ChatController");

beforeEach(() => jest.resetAllMocks());

test("dashboard read skips ambiguous senders instead of inferring them from bubble placement", async () => {
  const key = "akun-test::Buyer::Motor";
  Data.listThreads.mockReturnValue([
    { key, account_id: "akun-test", buyer: "Buyer", href: "/messages/t/123" },
  ]);
  Data.getAccounts.mockResolvedValue([
    { id: "akun-test", name: "Seller", profile: "profiles/test", linked: true, isActive: true },
  ]);
  Data.getMessages.mockReturnValue([]);
  openThreadByBuyer.mockResolvedValue(true);
  const bot = {
    init: jest.fn(),
    close: jest.fn().mockResolvedValue(),
    page: {
      url: () => "https://www.facebook.com/messages/t/123",
      evaluate: jest.fn().mockResolvedValue([
        { text: "Unknown left", out: false, directionVerified: false },
        { text: "Unknown right", out: true, directionVerified: false },
        { text: "Duplicate", out: false, directionVerified: true, duplicateText: true },
        { text: "Verified buyer", out: false, directionVerified: true },
        { text: "Verified seller", out: true, directionVerified: true },
        { text: "System event", sys: true },
      ]),
    },
  };
  Bot.mockImplementation(() => bot);
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await Controller.readThread({ params: { key: Buffer.from(key).toString("base64url") } }, res);
  expect(Data.addMessage.mock.calls).toEqual([
    [key, "buyer", "Verified buyer", null],
    [key, "bot", "Verified seller", null],
    [key, "system", "System event", null],
  ]);
  expect(res.json).toHaveBeenCalledWith({
    success: true,
    messages: 3,
    ambiguous: 3,
    complete: false,
  });
  expect(bot.close).toHaveBeenCalledTimes(1);
});
