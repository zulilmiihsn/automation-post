jest.mock("../src/web/services/dataService", () => ({
  listThreads: jest.fn(),
  getMessages: jest.fn(),
  getListings: jest.fn(),
}));
jest.mock("../src/services/chatReplyService", () => ({
  generateReply: jest.fn(),
}));
jest.mock("../src/core/bot", () => jest.fn());
jest.mock("../src/services/chatThread", () => ({
  MAX_THREADS_PER_SYNC: 30,
  THREAD_ROW_JS: () => [],
  THREAD_SCROLL_JS: () => [],
  BUBBLES_JS: () => [],
  collectThreadRows: jest.fn(),
  openThreadByBuyer: jest.fn(),
  sendTextToThread: jest.fn(),
}));

const DataService = require("../src/web/services/dataService");
const ChatReplyService = require("../src/services/chatReplyService");
const ChatController = require("../src/web/controllers/ChatController");

function response() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

describe("chat reply generation controller", () => {
  beforeEach(() => {
    DataService.listThreads.mockReset();
    DataService.getMessages.mockReset();
    DataService.getListings.mockReset();
    DataService.getListings.mockResolvedValue([{ title: "Honda Beat 2020" }]);
    ChatReplyService.generateReply.mockReset();
  });

  test("builds history from the stored thread and returns a draft", async () => {
    DataService.listThreads.mockReturnValue([
      { key: "akun_1::Eka::Beat", buyer: "Eka", topic: "Honda Beat 2020" },
    ]);
    DataService.getMessages.mockReturnValue([
      { sender: "buyer", text: "Masih ada?" },
      { sender: "human", text: "Ada, silakan cek." },
    ]);
    ChatReplyService.generateReply.mockResolvedValue({ reply: "Masih ada, bosku.", engine: "api" });
    const res = response();

    await ChatController.generateReply(
      {
        body: { threadKey: "akun_1::Eka::Beat", engine: "api" },
      },
      res,
    );

    expect(ChatReplyService.generateReply).toHaveBeenCalledWith({
      buyerMessage: "Masih ada?",
      listingContext: { title: "Honda Beat 2020" },
      history: [
        { text: "Masih ada?", isOutgoing: false },
        { text: "Ada, silakan cek.", isOutgoing: true },
      ],
      engine: "api",
      username: "Eka",
    });
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      reply: "Masih ada, bosku.",
      engine: "api",
    });
  });

  test("adds matching listing context so drafts follow the unit condition", async () => {
    DataService.listThreads.mockReturnValue([
      {
        key: "akun_1::Eka::Honda Beat 2020",
        buyer: "Eka",
        topic: "Honda Beat 2020",
      },
    ]);
    DataService.getMessages.mockReturnValue([{ sender: "buyer", text: "Bisa nego?" }]);
    DataService.getListings.mockResolvedValue([
      {
        title: "Honda Beat 2020",
        price: "12500000",
        condition: "Bekas - Baik",
        description: "Mesin normal.",
        location: "Berau",
      },
    ]);
    ChatReplyService.generateReply.mockResolvedValue({ reply: "Bisa tipis.", engine: "api" });
    const res = response();

    await ChatController.generateReply(
      {
        body: { threadKey: "akun_1::Eka::Honda Beat 2020", engine: "api" },
      },
      res,
    );

    expect(ChatReplyService.generateReply).toHaveBeenCalledWith(
      expect.objectContaining({
        listingContext: {
          title: "Honda Beat 2020",
          price: "12500000",
          condition: "Bekas - Baik",
          description: "Mesin normal.",
          location: "Berau",
        },
      }),
    );
  });

  test("returns 400 for an invalid engine", async () => {
    DataService.listThreads.mockReturnValue([
      { key: "thread", buyer: "Eka", topic: "Honda Beat 2020" },
    ]);
    DataService.getMessages.mockReturnValue([{ sender: "buyer", text: "Halo" }]);
    const err = new Error("Engine balas chat tidak dikenal: bad");
    err.code = "INVALID_ENGINE";
    ChatReplyService.generateReply.mockRejectedValue(err);
    const res = response();

    await ChatController.generateReply({ body: { threadKey: "thread", engine: "bad" } }, res);

    expect(res.status).toHaveBeenCalledWith(400);
  });

  test("returns 400 before touching a provider when threadKey is missing", async () => {
    const res = response();

    await ChatController.generateReply({ body: {} }, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(ChatReplyService.generateReply).not.toHaveBeenCalled();
  });

  test("declines to draft from an unresolved listing title", async () => {
    DataService.listThreads.mockReturnValue([{ key: "thread", buyer: "Eka", topic: "Honda" }]);
    DataService.getMessages.mockReturnValue([{ sender: "buyer", text: "Halo" }]);
    const res = response();

    await ChatController.generateReply({ body: { threadKey: "thread", engine: "api" } }, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(ChatReplyService.generateReply).not.toHaveBeenCalled();
  });
});
