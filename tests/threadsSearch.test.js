const { searchVisibleThreads } = require("../src/services/threadsSearch");
test("searches recent posts using an encoded query and only reads the page", async () => {
  const expected = {
    results: [
      { url: "https://www.threads.com/@buyer/post/ABC", publishedAt: "2026-07-01T01:15:00.000Z" },
    ],
    empty: false,
  };
  const page = {
    goto: jest.fn(),
    url: () => "https://www.threads.com/search",
    waitForFunction: jest.fn(),
    evaluate: jest.fn().mockResolvedValue(expected),
  };
  await expect(searchVisibleThreads(page, "cari motor & Berau")).resolves.toBe(expected);
  const address = new URL(page.goto.mock.calls[0][0]);
  expect(address.origin).toBe("https://www.threads.com");
  expect(address.pathname).toBe("/search");
  expect(address.searchParams.get("q")).toBe("cari motor & Berau");
  expect(address.searchParams.get("filter")).toBe("recent");
  expect(page.waitForFunction).toHaveBeenCalledTimes(1);
  expect(page.evaluate).toHaveBeenCalledTimes(1);
});
test("does not mask a search-page timeout as empty results", async () => {
  const error = new Error("timeout");
  const page = {
    goto: jest.fn(),
    url: () => "https://www.threads.com/search",
    waitForFunction: jest.fn().mockRejectedValue(error),
    evaluate: jest.fn(),
  };
  await expect(searchVisibleThreads(page, "motor")).rejects.toBe(error);
  expect(page.evaluate).not.toHaveBeenCalled();
});
