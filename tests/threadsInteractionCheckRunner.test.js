jest.mock("../src/web/services/dataService", () => ({ getThreadsAccount: jest.fn() }));
jest.mock("../src/web/services/threadsInteractionStore", () => ({
  claimInteractionCheck: jest.fn(),
  getInteraction: jest.fn(),
  finishInteractionCheck: jest.fn(),
  failInteractionCheck: jest.fn(),
}));
jest.mock("../src/services/threadsBrowser", () => ({ openThreadsSession: jest.fn() }));
jest.mock("../src/services/threadsInteractionCheck", () => ({
  checkThreadsInteraction: jest.fn(),
}));
const data = require("../src/web/services/dataService");
const store = require("../src/web/services/threadsInteractionStore");
const { openThreadsSession } = require("../src/services/threadsBrowser");
const { checkThreadsInteraction } = require("../src/services/threadsInteractionCheck");
const { main } = require("../scripts/threads-interaction-check");
const argv = process.argv;
let account, session;
beforeEach(() => {
  jest.resetAllMocks();
  process.argv = ["node", "check", "--interaction-id=7", "--check-attempt=3"];
  store.claimInteractionCheck.mockReturnValue(true);
  store.getInteraction.mockReturnValue({
    id: 7,
    account_id: "threads",
    expected_username: "operator",
  });
  account = {
    name: "Operator",
    username: "operator",
    linked: true,
    is_active: true,
    profile: "profiles/threads",
  };
  data.getThreadsAccount.mockReturnValue(account);
  session = { page: {}, browser: { close: jest.fn(async () => {}) } };
  openThreadsSession.mockResolvedValue(session);
  checkThreadsInteraction.mockResolvedValue({
    verified: false,
    replyUrl: null,
    message: "Insufficient proof",
  });
  store.finishInteractionCheck.mockReturnValue(true);
});
afterEach(() => {
  process.argv = argv;
});
test("checks and saves the exact attempt without resubmitting an interaction", async () => {
  await main();
  expect(store.claimInteractionCheck).toHaveBeenCalledWith(7, 3);
  expect(checkThreadsInteraction).toHaveBeenCalledWith(
    session.page,
    expect.objectContaining({ id: 7 }),
  );
  expect(store.finishInteractionCheck).toHaveBeenCalledWith(7, 3, {
    verified: false,
    replyUrl: null,
    message: "Insufficient proof",
  });
  expect(session.browser.close).toHaveBeenCalledTimes(1);
});
test("a duplicate/stale worker cannot launch the profile or alter the check", async () => {
  store.claimInteractionCheck.mockReturnValue(false);
  await expect(main()).rejects.toThrow(/diklaim/);
  expect(openThreadsSession).not.toHaveBeenCalled();
  expect(store.failInteractionCheck).not.toHaveBeenCalled();
});
test("profile traversal and switched identities are rejected before launching", async () => {
  data.getThreadsAccount.mockReturnValue({ ...account, profile: "data" });
  await expect(main()).rejects.toThrow(/Lokasi/);
  expect(openThreadsSession).not.toHaveBeenCalled();
  data.getThreadsAccount.mockReturnValue({ ...account, username: "other" });
  await expect(main()).rejects.toThrow(/berbeda/);
  expect(openThreadsSession).not.toHaveBeenCalled();
});
test("a switch after inspection prevents the final state update", async () => {
  data.getThreadsAccount
    .mockReturnValueOnce(account)
    .mockReturnValueOnce({ ...account, username: "other" });
  await expect(main()).rejects.toThrow(/berubah/);
  expect(store.finishInteractionCheck).not.toHaveBeenCalled();
  expect(store.failInteractionCheck).toHaveBeenCalledWith(7, 3, expect.any(String));
  expect(session.browser.close).toHaveBeenCalledTimes(1);
});
