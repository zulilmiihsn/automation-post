jest.mock("../src/web/services/dataService", () => ({
  getThreadsAccount: jest.fn(),
  createThreadsSearch: jest.fn(),
  failThreadsSearch: jest.fn(),
  getThreadsSearch: jest.fn(),
  getLatestThreadsSearch: jest.fn(),
  getListings: jest.fn(),
  requestThreadsAgentStop: jest.fn(),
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
  queues.isAnyRunning.mockReturnValue(false);
  data.getThreadsAccount.mockReturnValue({ linked: true, is_active: true });
  data.createThreadsSearch.mockReturnValue(7);
  queues.getQueue.mockReturnValue({ startThreadsSearch: jest.fn(() => true), once: jest.fn() });
});
test("starts a search as an exclusive read-only job", () => {
  const res = response();
  Controller.startSearch({ body: { accountId: "a", query: " cari motor " } }, res);
  expect(res.body).toEqual({ success: true, id: 7 });
  expect(data.createThreadsSearch).toHaveBeenCalledWith("a", "cari motor", "search", "home", "");
  expect(queues.getQueue().startThreadsSearch).toHaveBeenCalledWith(7);
});
test("rejects a busy queue, empty or multiline query, and inactive accounts", () => {
  for (const query of ["", "bad\nquery", "x".repeat(101)]) {
    const res = response();
    Controller.startSearch({ body: { accountId: "a", query } }, res);
    expect(res.statusCode).toBe(400);
  }
  queues.isAnyRunning.mockReturnValue(true);
  const busy = response();
  Controller.startSearch({ body: { accountId: "a", query: "motor" } }, busy);
  expect(busy.statusCode).toBe(409);
  queues.isAnyRunning.mockReturnValue(false);
  data.getThreadsAccount.mockReturnValue({ linked: true, is_active: false });
  const inactive = response();
  Controller.startSearch({ body: { accountId: "a", query: "motor" } }, inactive);
  expect(inactive.statusCode).toBe(400);
  expect(data.createThreadsSearch).not.toHaveBeenCalled();
});
test("starts the feed reader without a query and rejects unknown sources", () => {
  const res = response();
  Controller.startSearch({ body: { accountId: "a", source: "feed" } }, res);
  expect(res.statusCode).toBe(200);
  expect(data.createThreadsSearch).toHaveBeenCalledWith("a", "", "feed", "home", "");
  const invalid = response();
  Controller.startSearch({ body: { accountId: "a", source: "feed", query: "motor" } }, invalid);
  expect(invalid.statusCode).toBe(400);
  const unknown = response();
  Controller.startSearch({ body: { accountId: "a", source: "arbitrary" } }, unknown);
  expect(unknown.statusCode).toBe(400);
});
test("validates topic and profile targets without allowing arbitrary navigation", () => {
  let res = response();
  Controller.startSearch(
    { body: { accountId: "a", source: "feed", targetType: "topic", target: " Berau " } },
    res,
  );
  expect(res.statusCode).toBe(200);
  expect(data.createThreadsSearch).toHaveBeenLastCalledWith("a", "", "feed", "topic", "Berau");
  res = response();
  Controller.startSearch(
    {
      body: {
        accountId: "a",
        source: "feed",
        targetType: "profile",
        target: "https://www.threads.com/@larisbanar",
      },
    },
    res,
  );
  expect(res.statusCode).toBe(200);
  expect(data.createThreadsSearch).toHaveBeenLastCalledWith(
    "a",
    "",
    "feed",
    "profile",
    "larisbanar",
  );
  for (const target of [
    "https://evil.example/@foo",
    "https://threads.com/@foo/post/abc",
    "@foo/path",
    "",
  ]) {
    res = response();
    Controller.startSearch(
      { body: { accountId: "a", source: "feed", targetType: "profile", target } },
      res,
    );
    expect(res.statusCode).toBe(400);
  }
});
test("starts read-only conversation only for a valid Threads post URL", () => {
  let res = response();
  Controller.startSearch(
    {
      body: {
        accountId: "a",
        source: "conversation",
        targetType: "post",
        target: "https://www.threads.com/@seller/post/ABC?foo=1",
      },
    },
    res,
  );
  expect(res.statusCode).toBe(200);
  expect(data.createThreadsSearch).toHaveBeenLastCalledWith(
    "a",
    "",
    "conversation",
    "post",
    "https://www.threads.com/@seller/post/ABC",
  );
  for (const target of [
    "https://evil.example/@seller/post/ABC",
    "https://www.threads.com/@seller",
    "javascript:alert(1)",
  ]) {
    res = response();
    Controller.startSearch(
      { body: { accountId: "a", source: "conversation", targetType: "post", target } },
      res,
    );
    expect(res.statusCode).toBe(400);
  }
});
test("agent requires an explicit goal and per-run AI consent", () => {
  const base = {
    accountId: "a",
    source: "agent",
    targetType: "goal",
    target: "Cari pembeli motor Berau",
  };
  let res = response();
  Controller.startSearch({ body: base }, res);
  expect(res.statusCode).toBe(400);
  expect(data.createThreadsSearch).not.toHaveBeenCalled();
  res = response();
  Controller.startSearch({ body: { ...base, aiConsent: true } }, res);
  expect(res.statusCode).toBe(200);
  expect(data.createThreadsSearch).toHaveBeenCalledWith(
    "a",
    "",
    "agent",
    "goal",
    "Cari pembeli motor Berau",
    "api",
    false,
  );
  for (const target of ["", "x".repeat(501), "x\ny"]) {
    res = response();
    Controller.startSearch({ body: { ...base, target, aiConsent: true } }, res);
    expect(res.statusCode).toBe(400);
  }
});
test("accepts Codex only with explicit agent consent and rejects unknown engines", () => {
  const base = {
    accountId: "a",
    source: "agent",
    targetType: "goal",
    target: "Cari motor Berau",
    engine: "codex",
  };
  let res = response();
  Controller.startSearch({ body: base }, res);
  expect(res.statusCode).toBe(400);
  res = response();
  Controller.startSearch({ body: { ...base, aiConsent: true } }, res);
  expect(res.statusCode).toBe(200);
  expect(data.createThreadsSearch).toHaveBeenCalledWith(
    "a",
    "",
    "agent",
    "goal",
    "Cari motor Berau",
    "codex",
    false,
  );
  res = response();
  Controller.startSearch({ body: { ...base, engine: "other", aiConsent: true } }, res);
  expect(res.statusCode).toBe(400);
});
test("stop request targets only an active agent search", () => {
  data.requestThreadsAgentStop.mockReturnValue(true);
  let res = response();
  Controller.stopAgentSearch({ params: { id: "7" } }, res);
  expect(res.body.success).toBe(true);
  expect(data.requestThreadsAgentStop).toHaveBeenCalledWith(7);
  data.requestThreadsAgentStop.mockReturnValue(false);
  res = response();
  Controller.stopAgentSearch({ params: { id: "7" } }, res);
  expect(res.statusCode).toBe(409);
});
test("fails clearly when catalogue lookup fails instead of generating incomplete buyer hints", async () => {
  data.getThreadsSearch.mockReturnValue({
    source: "feed",
    status: "completed",
    results: [{ body: "Cari motor Berau" }],
  });
  data.getListings.mockRejectedValue(new Error("db"));
  const res = response();
  await Controller.getSearch({ params: { id: "7" } }, res);
  expect(res.statusCode).toBe(503);
  expect(res.body.error).toMatch(/Katalog/);
  expect(res.body.results).toBeUndefined();
});
test("returns buyer hints on conversation replies using current listings", async () => {
  data.getThreadsSearch.mockReturnValue({
    source: "conversation",
    status: "completed",
    results: [
      { kind: "root", body: "cari Vario" },
      { kind: "reply", body: "Cari motor Vario Berau", branch_key: "group" },
    ],
  });
  data.getListings.mockResolvedValue([
    {
      id: 286,
      title: "Honda Vario Gen 1",
      category: "Kendaraan",
      attributes: { "Jenis kendaraan": "Sepeda Motor" },
      isActive: true,
    },
  ]);
  const res = response();
  await Controller.getSearch({ params: { id: "7" } }, res);
  expect(res.body.results[0].buyer_signals).toBeUndefined();
  expect(res.body.results[1].buyer_signals).toMatchObject({
    candidate: true,
    matches: [{ id: 286, title: "Honda Vario Gen 1" }],
  });
  expect(res.body.results[1].branch_key).toBe("group");
});
test("interaction permission is a strict opt-in for agents only", () => {
  const base = {
    accountId: "a",
    source: "agent",
    targetType: "goal",
    target: "Like posting yang relevan",
    aiConsent: true,
  };
  for (const allowInteractions of ["true", 1, null]) {
    const res = response();
    Controller.startSearch({ body: { ...base, allowInteractions } }, res);
    expect(res.statusCode).toBe(400);
  }
  let res = response();
  Controller.startSearch(
    { body: { accountId: "a", query: "motor", allowInteractions: true } },
    res,
  );
  expect(res.statusCode).toBe(400);
  res = response();
  Controller.startSearch({ body: { ...base, allowInteractions: true } }, res);
  expect(res.statusCode).toBe(200);
  expect(data.createThreadsSearch).toHaveBeenLastCalledWith(
    "a",
    "",
    "agent",
    "goal",
    base.target,
    "api",
    true,
  );
});
test("marks a job failed if spawning is refused", () => {
  queues.getQueue.mockReturnValue({ startThreadsSearch: () => false });
  const res = response();
  Controller.startSearch({ body: { accountId: "a", query: "motor" } }, res);
  expect(res.statusCode).toBe(409);
  expect(data.failThreadsSearch).toHaveBeenCalledWith(7, expect.any(String));
});
