jest.mock("../src/web/services/dataService", () => ({
  getAccounts: jest.fn(),
}));
jest.mock("../src/services/chatAgentPlanner", () => ({
  planChatAgent: jest.fn(),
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
const ChatAgentPlanner = require("../src/services/chatAgentPlanner");
const ChatController = require("../src/web/controllers/ChatController");

function response() {
  return {
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
  };
}

describe("chat agent planning controller", () => {
  beforeEach(() => {
    DataService.getAccounts.mockReset();
    ChatAgentPlanner.planChatAgent.mockReset();
  });

  test("plans only for linked active accounts and returns account labels", async () => {
    DataService.getAccounts.mockResolvedValue([
      { id: "akun_1", fbName: "Sandi", linked: true, isActive: true },
      { id: "akun_2", name: "Belum Link", linked: false, isActive: true },
      { id: "akun_3", name: "Nonaktif", linked: true, isActive: false },
    ]);
    ChatAgentPlanner.planChatAgent.mockResolvedValue({
      summary: "Baca thread.",
      steps: [{ action: "read_threads", accountIds: ["akun_1"], limitPerAccount: 10 }],
    });
    const res = response();

    await ChatController.planAgent({ body: { instruction: "baca chat", engine: "api" } }, res);

    expect(ChatAgentPlanner.planChatAgent).toHaveBeenCalledWith({
      instruction: "baca chat",
      accounts: [{ id: "akun_1", fbName: "Sandi", linked: true, isActive: true }],
      engine: "api",
    });
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      plan: expect.objectContaining({ summary: "Baca thread." }),
      accounts: [{ id: "akun_1", name: "Sandi" }],
    });
  });

  test("rejects an empty instruction before calling the planner", async () => {
    const res = response();

    await ChatController.planAgent({ body: { instruction: "   " } }, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(ChatAgentPlanner.planChatAgent).not.toHaveBeenCalled();
  });

  test("returns 400 when there is no linked active account", async () => {
    DataService.getAccounts.mockResolvedValue([{ id: "akun_1", linked: false, isActive: true }]);
    const res = response();

    await ChatController.planAgent({ body: { instruction: "baca chat" } }, res);

    expect(res.status).toHaveBeenCalledWith(400);
    expect(ChatAgentPlanner.planChatAgent).not.toHaveBeenCalled();
  });
});
