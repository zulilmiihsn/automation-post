jest.mock("../src/web/services/dataService", () => ({
  getThreadsAccount: jest.fn(),
  getListings: jest.fn(),
  claimThreadsAttempt: jest.fn(),
  getThreadsPost: jest.fn(),
  markThreadsPost: jest.fn(),
  markThreadsPostFailed: jest.fn(),
  bindThreadsAccountSession: jest.fn(),
  markThreadsAccountLogin: jest.fn(),
  markThreadsAccountError: jest.fn(),
}));
jest.mock("../src/services/threadsBrowser", () => ({
  openThreadsSession: jest.fn(),
  publishThread: jest.fn(),
  loginThreads: jest.fn(),
}));
jest.mock("../src/services/threadsReplies", () => ({ getThreadsReplyAccountUsername: jest.fn() }));
jest.mock("../src/services/threadsListingReply", () => ({ replyToThreadsListing: jest.fn() }));
const data = require("../src/web/services/dataService");
const {
  loginThreads,
  openThreadsSession,
  publishThread,
} = require("../src/services/threadsBrowser");
const { getThreadsReplyAccountUsername } = require("../src/services/threadsReplies");
const { replyToThreadsListing } = require("../src/services/threadsListingReply");
const { LISTING_PROMO_REPLY } = require("../src/services/threadsContent");
const { main } = require("../scripts/threads");
const originalArgv = process.argv;
const originalExit = process.exitCode;
let session;
beforeEach(() => {
  jest.resetAllMocks();
  process.exitCode = 0;
  process.argv = [
    "node",
    "threads.js",
    "--account-id=threads_1",
    "--listing-ids=1,2",
    "--limit=2",
    "--no-image",
  ];
  data.getThreadsAccount.mockResolvedValue({
    id: "threads_1",
    name: "Operator",
    profile: "profiles/threads_accounts/threads_1",
    linked: true,
    is_active: true,
    username: "operator",
  });
  data.getListings.mockResolvedValue(
    [1, 2].map((id) => ({ id, title: "Motor " + id, price: 10000000, isActive: true, photos: [] })),
  );
  data.claimThreadsAttempt.mockReturnValueOnce(101).mockReturnValueOnce(102);
  data.getThreadsPost.mockImplementation((id) => ({
    id,
    status: "published",
    listing_id: id - 100,
    account_id: "threads_1",
    post_url: "https://www.threads.com/@operator/post/POST" + id,
  }));
  session = { page: {}, browser: { close: jest.fn(async () => {}) } };
  openThreadsSession.mockResolvedValue(session);
  getThreadsReplyAccountUsername.mockResolvedValue("operator");
  publishThread
    .mockResolvedValueOnce({
      status: "published",
      postUrl: "https://www.threads.com/@operator/post/POST101",
    })
    .mockResolvedValueOnce({
      status: "published",
      postUrl: "https://www.threads.com/@operator/post/POST102",
    });
  replyToThreadsListing.mockResolvedValue({
    status: "verified",
    replyUrl: "https://www.threads.com/@operator/post/REPLY",
  });
});
test("an unverifiable login never refreshes the stored Threads identity", async () => {
  process.argv = ["node", "threads.js", "--login", "--account-id=threads_1"];
  loginThreads.mockResolvedValue({ username: null });
  await expect(main()).rejects.toThrow("Username Threads tidak terverifikasi.");
  expect(data.markThreadsAccountLogin).not.toHaveBeenCalled();
  expect(data.markThreadsAccountError).toHaveBeenCalledWith(
    "threads_1",
    "Username Threads tidak terverifikasi.",
  );
});

test("registers the old Threads profile only through an explicit verified login", async () => {
  process.argv = ["node", "threads.js", "--login", "--account-id=threads"];
  data.getThreadsAccount.mockResolvedValue(null);
  loginThreads.mockResolvedValue({ username: "operator" });
  await expect(main()).rejects.toThrow("Akun Threads threads tidak ditemukan.");
  expect(loginThreads).not.toHaveBeenCalled();
  process.argv.push("--profile=profiles/threads");
  await main();
  expect(data.bindThreadsAccountSession).toHaveBeenCalledWith("threads", "operator", {
    adoptLegacy: true,
    avatarUrl: null,
  });
  expect(publishThread).not.toHaveBeenCalled();
});
afterEach(() => {
  process.argv = originalArgv;
  process.exitCode = originalExit;
});
test("each verified listing gets a reply only AFTER the parent is durably published", async () => {
  await main();
  expect(publishThread).toHaveBeenCalledTimes(2);
  expect(replyToThreadsListing).toHaveBeenCalledTimes(2);
  expect(data.markThreadsPost.mock.invocationCallOrder[0]).toBeLessThan(
    replyToThreadsListing.mock.invocationCallOrder[0],
  );
  expect(data.markThreadsPost.mock.invocationCallOrder[1]).toBeLessThan(
    replyToThreadsListing.mock.invocationCallOrder[1],
  );
  expect(replyToThreadsListing).toHaveBeenNthCalledWith(1, {
    page: session.page,
    post: data.getThreadsPost(101),
    expectedUsername: "operator",
  });
  expect(data.bindThreadsAccountSession).not.toHaveBeenCalled();
  expect(data.markThreadsPostFailed).not.toHaveBeenCalled();
  expect(session.browser.close).toHaveBeenCalledTimes(1);
});
test("an unverified parent stops the batch without any promotional reply and exits non-zero", async () => {
  publishThread.mockReset().mockResolvedValue({ status: "unverified", reason: "No proof" });
  await main();
  expect(replyToThreadsListing).not.toHaveBeenCalled();
  expect(publishThread).toHaveBeenCalledTimes(1);
  expect(data.markThreadsPost).toHaveBeenCalledWith(
    101,
    expect.objectContaining({ status: "unverified" }),
  );
  expect(process.exitCode).toBe(1);
});
test("failed parents never receive a reply", async () => {
  publishThread.mockReset().mockResolvedValue({ status: "failed", reason: "Composer unavailable" });
  await main();
  expect(replyToThreadsListing).not.toHaveBeenCalled();
  expect(data.markThreadsPostFailed).toHaveBeenCalledTimes(2);
});
test("an ambiguous reply stops the batch and never resets or reposts the published parent", async () => {
  replyToThreadsListing.mockResolvedValue({ status: "unverified", message: "Submit uncertain" });
  await main();
  expect(publishThread).toHaveBeenCalledTimes(1);
  expect(replyToThreadsListing).toHaveBeenCalledTimes(1);
  expect(data.markThreadsPost).toHaveBeenCalledWith(
    101,
    expect.objectContaining({ status: "published" }),
  );
  expect(data.markThreadsPostFailed).not.toHaveBeenCalled();
  expect(process.exitCode).toBe(1);
});
test("reply errors leave the parent published, stop safely, and close the session", async () => {
  replyToThreadsListing.mockRejectedValue(new Error("Submit timeout; reservation retained"));
  await main();
  expect(publishThread).toHaveBeenCalledTimes(1);
  expect(data.markThreadsPostFailed).not.toHaveBeenCalled();
  expect(replyToThreadsListing).toHaveBeenCalledTimes(1);
  expect(session.browser.close).toHaveBeenCalledTimes(1);
  expect(process.exitCode).toBe(1);
});
test("account identity mismatch prevents both publication and reply without silent bind", async () => {
  getThreadsReplyAccountUsername.mockResolvedValue("akun_salah");
  await expect(main()).rejects.toThrow(/berbeda dari akun tersimpan/i);
  expect(data.bindThreadsAccountSession).not.toHaveBeenCalled();
  expect(data.claimThreadsAttempt).not.toHaveBeenCalled();
  expect(publishThread).not.toHaveBeenCalled();
  expect(replyToThreadsListing).not.toHaveBeenCalled();
  expect(session.browser.close).toHaveBeenCalledTimes(1);
});

test("publish requires explicit account, active+linked state, and verified stored username", async () => {
  process.argv = ["node", "threads.js", "--listing-ids=1", "--limit=1", "--no-image"];
  await expect(main()).rejects.toThrow(/wajib dipilih secara eksplisit/i);
  expect(openThreadsSession).not.toHaveBeenCalled();

  process.argv = [
    "node",
    "threads.js",
    "--account-id=threads_1",
    "--listing-ids=1",
    "--limit=1",
    "--no-image",
  ];
  data.getThreadsAccount.mockResolvedValueOnce({
    id: "threads_1",
    name: "Operator",
    profile: "profiles/threads_accounts/threads_1",
    linked: true,
    is_active: false,
    username: "operator",
  });
  await expect(main()).rejects.toThrow(/tidak aktif/i);
  expect(openThreadsSession).not.toHaveBeenCalled();

  data.getThreadsAccount.mockResolvedValueOnce({
    id: "threads_1",
    name: "Operator",
    profile: "profiles/threads_accounts/threads_1",
    linked: true,
    is_active: true,
    username: "",
  });
  await expect(main()).rejects.toThrow(/Username akun Threads belum terverifikasi/i);
  expect(openThreadsSession).not.toHaveBeenCalled();
});
test("dry run includes the promotional copy but launches no browser or actions", async () => {
  process.argv.push("--dry-run");
  const log = jest.spyOn(console, "log").mockImplementation(() => {});
  try {
    await main();
    expect(log.mock.calls.flat().join("\n")).toContain(LISTING_PROMO_REPLY);
    expect(openThreadsSession).not.toHaveBeenCalled();
    expect(data.claimThreadsAttempt).not.toHaveBeenCalled();
    expect(replyToThreadsListing).not.toHaveBeenCalled();
  } finally {
    log.mockRestore();
  }
});
