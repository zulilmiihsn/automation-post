jest.mock("../src/services/threadsInteraction", () => ({ performThreadsInteraction: jest.fn() }));
const { performThreadsInteraction } = require("../src/services/threadsInteraction");
const { replyToThreadsListing } = require("../src/services/threadsListingReply");
const { LISTING_PROMO_REPLY } = require("../src/services/threadsContent");
const post = {
  status: "published",
  listing_id: 1,
  account_id: "threads",
  post_url: "https://www.threads.com/@operator/post/PARENT",
};
beforeEach(() => jest.clearAllMocks());
test("a verified own listing uses the shared durable reply executor with the fixed promotion", async () => {
  const result = {
    id: 3,
    status: "verified",
    replyUrl: "https://www.threads.com/@operator/post/REPLY",
  };
  performThreadsInteraction.mockResolvedValueOnce(result);
  const page = {};
  await expect(replyToThreadsListing({ page, post, expectedUsername: "operator" })).resolves.toBe(
    result,
  );
  expect(performThreadsInteraction).toHaveBeenCalledTimes(1);
  expect(performThreadsInteraction).toHaveBeenCalledWith({
    page,
    accountId: "threads",
    expectedUsername: "operator",
    action: "reply",
    target: post.post_url,
    text: LISTING_PROMO_REPLY,
    canAct: expect.any(Function),
  });
  expect(LISTING_PROMO_REPLY).toContain("https://belimotorsah.vercel.app");
  expect(LISTING_PROMO_REPLY.length).toBeLessThanOrEqual(500);
});
test.each([
  { status: "posting" },
  { status: "unverified" },
  { status: "failed" },
  { listing_id: null },
  { account_id: "" },
  { post_url: null },
  { post_url: "https://example.com/@operator/post/PARENT" },
  { post_url: "https://www.threads.com/@other/post/PARENT" },
])("unsafe or unverified parent is never replied to: %j", async (patch) => {
  await expect(
    replyToThreadsListing({ page: {}, post: { ...post, ...patch }, expectedUsername: "operator" }),
  ).rejects.toThrow();
  expect(performThreadsInteraction).not.toHaveBeenCalled();
});
test("unknown sender never reaches the executor", async () => {
  await expect(replyToThreadsListing({ page: {}, post, expectedUsername: "" })).rejects.toThrow();
  expect(performThreadsInteraction).not.toHaveBeenCalled();
});
test("ambiguity and duplicate reservations are propagated without retry", async () => {
  performThreadsInteraction.mockResolvedValueOnce({ id: 3, status: "unverified" });
  await expect(
    replyToThreadsListing({ page: {}, post, expectedUsername: "operator" }),
  ).resolves.toMatchObject({ status: "unverified" });
  expect(performThreadsInteraction).toHaveBeenCalledTimes(1);
  performThreadsInteraction.mockRejectedValueOnce(new Error("Interaksi duplikat"));
  await expect(
    replyToThreadsListing({ page: {}, post, expectedUsername: "operator" }),
  ).rejects.toThrow("duplikat");
  expect(performThreadsInteraction).toHaveBeenCalledTimes(2);
});
