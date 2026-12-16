jest.mock("../src/web/services/dataService", () => ({
  claimThreadsSearch: jest.fn(),
  getThreadsSearch: jest.fn(),
  getThreadsAccount: jest.fn(),
  bindThreadsAgentIdentity: jest.fn(),
  failThreadsSearch: jest.fn(),
  completeThreadsAgent: jest.fn(),
}));
jest.mock("../src/services/threadsBrowser", () => ({ openThreadsSession: jest.fn() }));
jest.mock("../src/services/threadsReplies", () => ({ getThreadsReplyAccountUsername: jest.fn() }));
jest.mock("../src/services/threadsAgent", () => ({ runThreadsAgent: jest.fn() }));
const data = require("../src/web/services/dataService");
const { openThreadsSession } = require("../src/services/threadsBrowser");
const { getThreadsReplyAccountUsername } = require("../src/services/threadsReplies");
const { runThreadsAgent } = require("../src/services/threadsAgent");
const { main } = require("../scripts/threads-search");
const argv = process.argv;
let session;
beforeEach(() => {
  jest.resetAllMocks();
  process.argv = ["node", "threads-search.js", "--search-id=7"];
  data.claimThreadsSearch.mockReturnValue(true);
  data.getThreadsSearch.mockReturnValue({
    id: 7,
    source: "agent",
    account_id: "threads",
    allow_interactions: 1,
  });
  data.getThreadsAccount.mockReturnValue({
    name: "Threads",
    profile: "profiles/threads",
    linked: true,
    is_active: true,
    username: "larisbanar",
  });
  session = { page: {}, browser: { close: jest.fn(async () => {}) } };
  openThreadsSession.mockResolvedValue(session);
  getThreadsReplyAccountUsername.mockResolvedValue("larisbanar");
});
afterEach(() => {
  process.argv = argv;
});
test("verified registered session is bound before the actual agent starts", async () => {
  await main();
  expect(openThreadsSession).toHaveBeenCalledWith(
    expect.objectContaining({
      profileDir: expect.stringMatching(/profiles[\\/]threads$/),
      retryLogin: false,
    }),
  );
  expect(data.bindThreadsAgentIdentity).toHaveBeenCalledWith(7, "larisbanar");
  expect(data.bindThreadsAgentIdentity.mock.invocationCallOrder[0]).toBeLessThan(
    runThreadsAgent.mock.invocationCallOrder[0],
  );
  expect(runThreadsAgent).toHaveBeenCalledWith({ page: session.page, searchId: 7, store: data });
  expect(session.browser.close).toHaveBeenCalledTimes(1);
});
test("a legacy folder cannot stand in for an unregistered account", async () => {
  data.getThreadsAccount.mockReturnValue(null);
  await expect(main()).rejects.toThrow("Akun Threads tidak aktif atau belum login.");
  expect(openThreadsSession).not.toHaveBeenCalled();
  expect(runThreadsAgent).not.toHaveBeenCalled();
});
test("unverified session never binds or reaches the planner", async () => {
  openThreadsSession.mockRejectedValue(new Error("Login required"));
  await expect(main()).rejects.toThrow("Login required");
  expect(data.bindThreadsAgentIdentity).not.toHaveBeenCalled();
  expect(runThreadsAgent).not.toHaveBeenCalled();
  expect(data.failThreadsSearch).toHaveBeenCalledWith(7, "Login required");
});
test("identity mismatch closes the browser and fails without planner or interaction", async () => {
  getThreadsReplyAccountUsername.mockResolvedValue("akun_berbeda");
  await expect(main()).rejects.toThrow(/berbeda dari akun tersimpan/i);
  expect(data.bindThreadsAgentIdentity).not.toHaveBeenCalled();
  expect(runThreadsAgent).not.toHaveBeenCalled();
  expect(session.browser.close).toHaveBeenCalledTimes(1);
});

test("empty stored username rejects agent run before opening browser (no silent bind)", async () => {
  data.getThreadsAccount.mockReturnValue({
    name: "Threads",
    profile: "profiles/threads",
    linked: true,
    is_active: true,
    username: "",
  });
  await expect(main()).rejects.toThrow(/Username akun Threads belum terverifikasi/i);
  expect(openThreadsSession).not.toHaveBeenCalled();
  expect(data.bindThreadsAgentIdentity).not.toHaveBeenCalled();
  expect(runThreadsAgent).not.toHaveBeenCalled();
});
