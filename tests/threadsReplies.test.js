const {
  getThreadsReplyAccountUsername,
  normalizeThreadsPostUrl,
  readVisibleReplies,
} = require("../src/services/threadsReplies");

test("reads the signed-in profile link directly without navigating", async () => {
  const profile = { waitFor: jest.fn(), getAttribute: jest.fn().mockResolvedValue("/@account") };
  const page = {
    goto: jest.fn(),
    locator: () => ({ first: () => ({ getByRole: () => profile }) }),
  };
  await expect(getThreadsReplyAccountUsername(page)).resolves.toBe("account");
  expect(page.goto).not.toHaveBeenCalled();
});

test("does not use a fixed sleep while waiting for replies", async () => {
  const page = {
    goto: jest.fn(),
    waitForFunction: jest.fn(),
    evaluate: jest.fn().mockResolvedValue({ replies: [], empty: true }),
    waitForTimeout: jest.fn(),
  };
  await expect(
    readVisibleReplies(page, "https://www.threads.com/@user/post/Ab_12", "user"),
  ).resolves.toMatchObject({ status: "empty" });
  expect(page.waitForFunction).toHaveBeenCalled();
  expect(page.waitForTimeout).not.toHaveBeenCalled();
});

test("only permits canonical Threads post URLs", () => {
  expect(normalizeThreadsPostUrl("https://www.threads.com/@user/post/Ab_12?x=1")).toBe(
    "https://www.threads.com/@user/post/Ab_12",
  );
  expect(normalizeThreadsPostUrl("https://threads.com.evil.test/@user/post/Ab_12")).toBeNull();
  expect(normalizeThreadsPostUrl("https://www.threads.com/@user/post/Ab_12/media")).toBeNull();
  expect(normalizeThreadsPostUrl("http://www.threads.com/@user/post/Ab_12")).toBeNull();
});

test("refuses to open a post that is not owned by the signed-in account", async () => {
  const page = { goto: jest.fn() };
  await expect(
    readVisibleReplies(page, "https://www.threads.com/@other/post/Ab_12", "user"),
  ).rejects.toThrow("bukan milik");
  expect(page.goto).not.toHaveBeenCalled();
});
