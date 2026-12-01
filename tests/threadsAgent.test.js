process.env.NODE_ENV = "test";
jest.mock("../src/services/threadsFeed", () => ({ readThreadsFeed: jest.fn() }));
jest.mock("../src/services/threadsConversation", () => ({ readThreadsConversation: jest.fn() }));
jest.mock("../src/services/threadsAgentImage", () => ({ inspectPostImage: jest.fn() }));
const data = require("../src/web/services/dataService");
const { db } = require("../src/web/services/database");
const interactionStore = require("../src/web/services/threadsInteractionStore");
function mockInteraction(action, status) {
  return Number(
    db
      .prepare(
        "INSERT INTO threads_interactions(account_id,post_url,action,comment_text,status) VALUES(?,?,?,?,?)",
      )
      .run(
        account.id,
        root,
        action === "reply" ? "comment" : action,
        action === "reply" ? "Model apa yang dicari?" : "",
        status,
      ).lastInsertRowid,
  );
}
const { runThreadsAgent } = require("../src/services/threadsAgent");
const { validateDecision } = require("../src/services/threadsAgentPlanner");
const { readThreadsFeed } = require("../src/services/threadsFeed");
const { readThreadsConversation } = require("../src/services/threadsConversation");
const root = "https://www.threads.com/@seller/post/AAA";
const reply = "https://www.threads.com/@buyer/post/BBB";
const post = {
  url: root,
  author: "seller",
  body: "Jual motor",
  publishedAt: "2026-01-01T00:00:00.000Z",
  hasImage: true,
};
const comment = {
  url: reply,
  author: "buyer",
  body: "Cari Vario Berau",
  publishedAt: "2026-01-01T01:00:00.000Z",
  kind: "reply",
  branchKey: reply,
};
const context = {
  goal: "Cari pembeli motor Berau",
  observations: [{ post_url: root, author: "seller", has_image: 1 }],
  steps: [],
};
const decision = (action, target = "", extra = {}) => ({
  action,
  target,
  reason: "Relevan dengan tujuan",
  findings: [],
  ...extra,
});
const ids = [];
const account = data.addThreadsAccount("Agent test");
data.markThreadsAccountLogin(account.id, { username: "operator" });
function create(allowInteractions = false) {
  const id = data.createThreadsSearch(
    account.id,
    "",
    "agent",
    "goal",
    "Cari pembeli motor Berau",
    "api",
    allowInteractions,
  );
  ids.push(id);
  data.claimThreadsSearch(id);
  data.bindThreadsAgentIdentity(id, "operator");
  return id;
}
afterAll(() => {
  for (const id of ids) {
    db.prepare("DELETE FROM threads_agent_findings WHERE search_id=?").run(id);
    db.prepare("DELETE FROM threads_agent_steps WHERE search_id=?").run(id);
    db.prepare("DELETE FROM threads_search_results WHERE search_id=?").run(id);
    db.prepare("DELETE FROM threads_searches WHERE id=?").run(id);
  }
  db.prepare("DELETE FROM threads_interactions WHERE account_id=?").run(account.id);
  db.prepare("DELETE FROM threads_accounts WHERE id=?").run(account.id);
});
beforeEach(() => jest.clearAllMocks());
test("rejects unobserved URLs, arbitrary actions, duplicate navigation, and unobserved images", () => {
  expect(() =>
    validateDecision(decision("conversation", "https://evil.example/@x/post/Y"), context),
  ).toThrow();
  expect(() => validateDecision(decision("profile", "stranger"), context)).toThrow(/bukti/);
  expect(() =>
    validateDecision(decision("conversation", "https://www.threads.com/@other/post/Z"), context),
  ).toThrow(/bukti/);
  expect(() =>
    validateDecision(decision("image", root), {
      ...context,
      observations: [{ ...context.observations[0], has_image: 0 }],
    }),
  ).toThrow(/Gambar/);
  expect(() => validateDecision(decision("like", root), context)).toThrow(/valid/);
  expect(() =>
    validateDecision(decision("conversation", root), {
      ...context,
      steps: [{ action: "conversation", target: root }],
    }),
  ).toThrow(/mengulang/);
  expect(validateDecision(decision("profile", "@seller"), context).target).toBe("seller");
  expect(validateDecision(decision("image", root), context).target).toBe(root);
  expect(
    validateDecision(decision("conversation", root), {
      ...context,
      goal: `Periksa ${root}`,
      observations: [],
    }).target,
  ).toBe(root);
});
test("only keeps findings referring to observed posts and enforces conversation budget", () => {
  const result = validateDecision(
    decision("finish", "", {
      summary: "Selesai",
      findings: [
        { url: root, reason: "Periksa" },
        { url: reply, reason: "Tidak teramati" },
      ],
    }),
    context,
  );
  expect(result.findings).toEqual([{ url: root, reason: "Periksa" }]);
  expect(() =>
    validateDecision(decision("conversation", root), {
      ...context,
      steps: Array.from({ length: 4 }, (_, i) => ({
        action: "conversation",
        target: `https://www.threads.com/@a/post/${i}`,
      })),
    }),
  ).toThrow(/Batas/);
});
test("chains a topic to a conversation and persists evidence, provenance and AI assessment", async () => {
  const id = create();
  readThreadsFeed.mockResolvedValue({ results: [post], reason: "Batas feed" });
  readThreadsConversation.mockResolvedValue({
    results: [{ ...post, kind: "root" }, comment],
    reason: "Sebagian",
    expansions: 1,
  });
  const choices = [
    decision("topic", "Berau"),
    decision("conversation", root),
    decision("finish", "", {
      summary: "Ada potensi",
      findings: [{ url: reply, reason: "Menyebut mencari Vario" }],
    }),
  ];
  const decide = jest.fn(async (state) => validateDecision(choices.shift(), state));
  await runThreadsAgent({ page: {}, searchId: id, store: data, decide });
  const result = data.getThreadsSearch(id);
  expect(result.status).toBe("completed");
  expect(result.steps.map((s) => s.action)).toEqual(["topic", "conversation", "finish"]);
  expect(result.results).toHaveLength(2);
  expect(result.results.find((r) => r.post_url === reply)).toMatchObject({
    origin_url: root,
    kind: "reply",
    source_step: 2,
  });
  expect(result.findings).toEqual([{ post_url: reply, reason: "Menyebut mencari Vario" }]);
  expect(readThreadsFeed).toHaveBeenCalledWith({}, expect.objectContaining({ ocrEnabled: false }));
  expect(decide).toHaveBeenCalledTimes(3);
});
test("preserves completed evidence when a later action fails", async () => {
  const id = create();
  readThreadsFeed.mockResolvedValue({ results: [post], reason: "ok" });
  readThreadsConversation.mockRejectedValue(new Error("halaman gagal"));
  const choices = [decision("topic", "Berau"), decision("conversation", root)];
  const decide = async (state) => validateDecision(choices.shift(), state);
  await expect(runThreadsAgent({ page: {}, searchId: id, store: data, decide })).rejects.toThrow(
    "halaman gagal",
  );
  data.failThreadsSearch(id, "halaman gagal");
  const result = data.getThreadsSearch(id);
  expect(result.status).toBe("failed");
  expect(result.results).toHaveLength(1);
  expect(result.steps.map((s) => s.status)).toEqual(["completed", "failed"]);
});
test("assesses the final batch before stopping at the 100-post limit", async () => {
  const id = create();
  const posts = Array.from({ length: 100 }, (_, i) => ({
    ...post,
    url: `https://www.threads.com/@seller/post/P${i}`,
  }));
  readThreadsFeed.mockResolvedValue({ results: posts, reason: "limit" });
  const decide = jest.fn(async (state) =>
    state.mustFinish
      ? validateDecision(
          decision("finish", "", {
            summary: "Batas",
            findings: [{ url: posts[99].url, reason: "Perlu diperiksa" }],
          }),
          state,
        )
      : validateDecision(decision("topic", "Berau"), state),
  );
  await runThreadsAgent({ page: {}, searchId: id, store: data, decide });
  const result = data.getThreadsSearch(id);
  expect(result.status).toBe("completed");
  expect(result.results).toHaveLength(100);
  expect(result.findings[0].post_url).toBe(posts[99].url);
  expect(result.message).toContain("Batas riset");
  expect(decide).toHaveBeenCalledTimes(2);
});
test("stop requested while the AI is deciding prevents another browser action", async () => {
  const id = create();
  const decide = async (state) => {
    data.requestThreadsAgentStop(id);
    return validateDecision(decision("topic", "Berau"), state);
  };
  await runThreadsAgent({ page: {}, searchId: id, store: data, decide });
  const result = data.getThreadsSearch(id);
  expect(result.status).toBe("completed");
  expect(result.message).toContain("Dihentikan");
  expect(result.steps).toEqual([]);
  expect(readThreadsFeed).not.toHaveBeenCalled();
});
test("write validation requires consent, observed targets, valid reply text, and a shared budget", () => {
  const allowed = { ...context, allowInteractions: true };
  expect(validateDecision(decision("like", root), allowed)).toMatchObject({
    action: "like",
    text: "",
  });
  expect(() => validateDecision(decision("reply", root), allowed)).toThrow(/Teks/);
  expect(() =>
    validateDecision(decision("reply", root, { text: "x".repeat(501) }), allowed),
  ).toThrow(/Teks/);
  expect(
    validateDecision(decision("reply", root, { text: "Model apa yang dicari?" }), allowed).text,
  ).toBe("Model apa yang dicari?");
  expect(() => validateDecision(decision("like", reply), { ...allowed, goal: reply })).toThrow(
    /belum terbaca/,
  );
  expect(() =>
    validateDecision(decision("repost", root), {
      ...allowed,
      steps: [{ action: "like" }, { action: "reply" }, { action: "repost" }],
    }),
  ).toThrow(/Batas interaksi/);
});
test("runner independently rejects a malicious planner write when read-only", async () => {
  const id = create();
  const interact = jest.fn();
  await expect(
    runThreadsAgent({
      page: {},
      searchId: id,
      store: data,
      interact,
      decide: async () => decision("like", root),
    }),
  ).rejects.toThrow(/izin eksplisit/);
  expect(interact).not.toHaveBeenCalled();
});
test("executes an authorized action and records its result before the next model call", async () => {
  const id = create(true);
  readThreadsFeed.mockResolvedValue({ results: [post], reason: "ok" });
  const choices = [
    decision("home"),
    decision("like", root),
    decision("finish", "", { summary: "Like diperiksa" }),
  ];
  const interactionId = mockInteraction("like", "verified");
  const interact = jest.fn(async (options) => {
    expect(options.canAct()).toBe(true);
    return { id: interactionId, status: "verified", message: "Aktif" };
  });
  await runThreadsAgent({
    page: {},
    searchId: id,
    store: data,
    interact,
    decide: async () => choices.shift(),
  });
  expect(interact).toHaveBeenCalledTimes(1);
  expect(data.getThreadsSearch(id).steps[1].message).toContain(`#${interactionId} (verified)`);
});
test("interactive runs cannot reach the planner without a bound identity", async () => {
  const id = create(true);
  db.prepare("UPDATE threads_searches SET account_username=NULL WHERE id=?").run(id);
  const decide = jest.fn();
  await expect(runThreadsAgent({ page: {}, searchId: id, store: data, decide })).rejects.toThrow(
    /belum terikat/,
  );
  expect(decide).not.toHaveBeenCalled();
});
test("an account switch during planning cannot authorize the next submit", async () => {
  const id = create(true);
  readThreadsFeed.mockResolvedValue({ results: [post], reason: "ok" });
  const choices = [decision("home"), decision("like", root)];
  const decide = async () => {
    if (choices.length === 1) data.markThreadsAccountLogin(account.id, { username: "switched" });
    return choices.shift();
  };
  const interact = jest.fn(async (options) => {
    expect(options.expectedUsername).toBe("operator");
    expect(options.canAct()).toBe(false);
    throw new Error("Account switched; no click");
  });
  try {
    await expect(
      runThreadsAgent({ page: {}, searchId: id, store: data, decide, interact }),
    ).rejects.toThrow(/Account switched/);
  } finally {
    data.markThreadsAccountLogin(account.id, { username: "operator" });
  }
});
test("verified reply URL is persisted and returned with the associated run step", async () => {
  const id = create(true);
  readThreadsFeed.mockResolvedValue({ results: [post], reason: "ok" });
  const choices = [
    decision("home"),
    decision("reply", root, { text: "Model apa yang dicari?" }),
    decision("finish", "", { summary: "Balasan terverifikasi" }),
  ];
  const interactionId = mockInteraction("reply", "unverified");
  const replyUrl = "https://www.threads.com/@operator/post/NEW";
  interactionStore.finishInteraction(interactionId, "verified", null, replyUrl);
  await runThreadsAgent({
    page: {},
    searchId: id,
    store: data,
    decide: async () => choices.shift(),
    interact: async () => ({
      id: interactionId,
      status: "verified",
      replyUrl,
      message: "Bukti cocok",
    }),
  });
  expect(data.getThreadsSearch(id).steps[1]).toMatchObject({
    interaction_id: interactionId,
    interaction_status: "verified",
    reply_url: replyUrl,
  });
});
test("unverified reply stops before any further planning or interaction", async () => {
  const id = create(true);
  readThreadsFeed.mockResolvedValue({ results: [post], reason: "ok" });
  const choices = [decision("home"), decision("reply", root, { text: "Model apa yang dicari?" })];
  const decide = jest.fn(async () => choices.shift());
  const interactionId = mockInteraction("reply", "unverified");
  const interact = jest.fn(async () => ({
    id: interactionId,
    status: "unverified",
    message: "Periksa manual",
  }));
  await runThreadsAgent({ page: {}, searchId: id, store: data, interact, decide });
  expect(decide).toHaveBeenCalledTimes(2);
  expect(data.getThreadsSearch(id).message).toContain("belum terverifikasi");
});
