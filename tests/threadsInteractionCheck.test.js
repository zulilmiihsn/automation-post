process.env.NODE_ENV = "test";
jest.mock("../src/services/threadsReplies", () => ({
  ...jest.requireActual("../src/services/threadsReplies"),
  getThreadsReplyAccountUsername: jest.fn(),
}));
jest.mock("../src/services/threadsReplyProof", () => ({
  verifyThreadsReplyPublication: jest.fn(),
}));
jest.mock("../src/services/threadsInteraction", () => ({ inspectThreadsReaction: jest.fn() }));
const { getThreadsReplyAccountUsername } = require("../src/services/threadsReplies");
const { verifyThreadsReplyPublication } = require("../src/services/threadsReplyProof");
const { inspectThreadsReaction } = require("../src/services/threadsInteraction");
const { checkThreadsInteraction } = require("../src/services/threadsInteractionCheck");
const target = "https://www.threads.com/@buyer/post/ROOT";
let page, row;
beforeEach(() => {
  jest.resetAllMocks();
  const locator = {
    first: () => locator,
    waitFor: jest.fn(async () => {}),
    count: jest.fn(async () => 0),
  };
  page = { goto: jest.fn(async () => {}), locator: () => locator, getByRole: () => locator };
  row = { post_url: target, expected_username: "operator", action: "like" };
  getThreadsReplyAccountUsername.mockResolvedValue("operator");
});
test.each([true, false])(
  "like observation %s never invokes the posting executor or reply planner",
  async (active) => {
    inspectThreadsReaction.mockResolvedValue(active);
    expect(await checkThreadsInteraction(page, row)).toMatchObject({
      verified: active,
      replyUrl: null,
    });
    expect(inspectThreadsReaction).toHaveBeenCalledWith(page, { target, action: "like" });
    expect(verifyThreadsReplyPublication).not.toHaveBeenCalled();
  },
);
test("reply verification uses stored baseline and submit time rather than inventing a fresh baseline", async () => {
  row = {
    ...row,
    action: "comment",
    comment_text: "Model apa?",
    reply_baseline: JSON.stringify([target]),
    submitted_at: "2026-11-16T14:00:00.000Z",
  };
  const replyUrl = "https://www.threads.com/@operator/post/NEW";
  verifyThreadsReplyPublication.mockResolvedValue({ replyUrl, reason: "Fresh proof matched" });
  expect(await checkThreadsInteraction(page, row)).toEqual({
    verified: true,
    replyUrl,
    message: "Fresh proof matched",
  });
  expect(verifyThreadsReplyPublication).toHaveBeenCalledWith(page, {
    target,
    username: "operator",
    text: row.comment_text,
    beforeUrls: [target],
    submittedAt: row.submitted_at,
  });
});
test("missing historical evidence stops before opening a target", async () => {
  await expect(
    checkThreadsInteraction(page, { ...row, action: "comment", reply_baseline: null }),
  ).rejects.toThrow(/Baseline/);
  expect(page.goto).not.toHaveBeenCalled();
});
test("a changed browser identity aborts the check instead of changing the stored sender", async () => {
  getThreadsReplyAccountUsername.mockResolvedValue("other");
  await expect(checkThreadsInteraction(page, row)).rejects.toThrow(/berbeda/);
  expect(inspectThreadsReaction).not.toHaveBeenCalled();
});
test("an account switch after reading prevents recording a positive result", async () => {
  getThreadsReplyAccountUsername.mockResolvedValueOnce("operator").mockResolvedValueOnce("other");
  inspectThreadsReaction.mockResolvedValue(true);
  await expect(checkThreadsInteraction(page, row)).rejects.toThrow(/berubah/);
});
