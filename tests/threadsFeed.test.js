jest.mock("../src/services/threadsSearch", () => ({ readThreadsPage: jest.fn() }));
jest.mock("../src/services/threadsOcr", () => ({ readImageText: jest.fn() }));
const { readThreadsPage } = require("../src/services/threadsSearch");
const { readThreadsFeed } = require("../src/services/threadsFeed");
const { readImageText } = require("../src/services/threadsOcr");
const post = (n) => ({
  url: `https://www.threads.com/@a/post/${n}`,
  author: "a",
  body: "text",
  publishedAt: "2026-01-01T00:00:00.000Z",
});
const mockPage = () => ({
  goto: jest.fn(),
  url: () => "https://www.threads.com/",
  locator: () => ({ first: () => ({ waitFor: jest.fn() }) }),
  evaluate: jest.fn().mockResolvedValue({ y: 0, links: [] }),
  waitForFunction: jest.fn(),
});
beforeEach(() => jest.clearAllMocks());
test("scrolls until the limit, deduplicates URLs and does not interact with posts", async () => {
  const page = mockPage();
  readThreadsPage
    .mockResolvedValueOnce({ results: Array.from({ length: 20 }, (_, i) => post(i)) })
    .mockResolvedValueOnce({
      results: [post(0), ...Array.from({ length: 10 }, (_, i) => post(i + 20))],
    });
  const result = await readThreadsFeed(page);
  expect(result.results).toHaveLength(25);
  expect(result.reason).toContain("25");
  expect(readThreadsPage).toHaveBeenCalledWith(page, true, true);
  expect(page.evaluate).toHaveBeenCalledTimes(1);
  expect(page.waitForFunction).toHaveBeenCalledTimes(2);
});
test("runs OCR for a visible image without retrying an error", async () => {
  const page = mockPage();
  const error = new Error("timeout");
  error.name = "TimeoutError";
  page.waitForFunction.mockResolvedValueOnce(true).mockRejectedValue(error);
  const image = { postUrl: post(1).url };
  readThreadsPage.mockResolvedValue({ results: [{ ...post(1), hasImage: true, image }] });
  readImageText.mockResolvedValue({ status: "failed", text: "" });
  const result = await readThreadsFeed(page);
  expect(readImageText).toHaveBeenCalledTimes(1);
  expect(result.results[0].ocr.status).toBe("failed");
});
test("opens a topic directly with the Threads tag filter", async () => {
  const page = mockPage();
  page.url = () => "https://www.threads.com/search?q=Berau&serp_type=tags&filter=recent";
  const error = new Error("timeout");
  error.name = "TimeoutError";
  page.waitForFunction.mockResolvedValueOnce(true).mockRejectedValue(error);
  readThreadsPage.mockResolvedValue({ results: [] });
  await readThreadsFeed(page, { targetType: "topic", target: "Berau" });
  const url = new URL(page.goto.mock.calls[0][0]);
  expect(url.searchParams.get("q")).toBe("Berau");
  expect(url.searchParams.get("serp_type")).toBe("tags");
  expect(url.searchParams.get("filter")).toBe("recent");
});
test("profile scan excludes posts by other authors", async () => {
  const page = mockPage();
  page.url = () => "https://www.threads.com/@seller";
  const error = new Error("timeout");
  error.name = "TimeoutError";
  page.waitForFunction.mockResolvedValueOnce(true).mockRejectedValue(error);
  readThreadsPage.mockResolvedValue({
    results: [
      { ...post(1), author: "seller" },
      { ...post(2), author: "other" },
    ],
  });
  const result = await readThreadsFeed(page, { targetType: "profile", target: "seller" });
  expect(result.results.map((x) => x.author)).toEqual(["seller"]);
});
test("rejects arbitrary target URLs", async () => {
  const page = mockPage();
  await expect(
    readThreadsFeed(page, { targetType: "profile", target: "evil.example/x" }),
  ).rejects.toThrow("tidak valid");
  expect(page.goto).not.toHaveBeenCalled();
});
test("returns partial results when the feed stops advancing", async () => {
  const page = mockPage();
  const error = new Error("timeout");
  error.name = "TimeoutError";
  page.waitForFunction.mockResolvedValueOnce(true).mockRejectedValue(error);
  readThreadsPage.mockResolvedValue({ results: [post(1)] });
  const result = await readThreadsFeed(page);
  expect(result.results).toEqual([post(1)]);
  expect(result.reason).toContain("batas waktu");
  expect(page.evaluate).toHaveBeenCalledTimes(1);
});
test("propagates browser errors instead of reporting a successful scan", async () => {
  const page = mockPage();
  page.waitForFunction.mockRejectedValue(new Error("closed"));
  readThreadsPage.mockResolvedValue({ results: [] });
  await expect(readThreadsFeed(page)).rejects.toThrow("closed");
});
