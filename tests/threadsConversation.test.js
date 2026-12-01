const { readThreadsConversation } = require("../src/services/threadsConversation");
const url = "https://www.threads.com/@seller/post/ABC";
const root = {
  url,
  author: "seller",
  body: "Motor dijual",
  publishedAt: "2026-01-01T00:00:00Z",
  kind: "root",
};
function mockPage({ buttonCount = 0 } = {}) {
  const button = {
    count: jest.fn().mockResolvedValue(buttonCount),
    evaluate: jest.fn(),
    click: jest.fn(),
  };
  const buttons = { first: () => button };
  const column = {
    locator: jest.fn((selector) =>
      selector.includes(":visible")
        ? { filter: () => buttons }
        : selector.includes("[data-local-read-expanded=")
          ? button
          : { count: jest.fn().mockResolvedValue(1) },
    ),
  };
  const page = {
    goto: jest.fn(),
    url: () => url,
    waitForFunction: jest.fn(),
    evaluate: jest.fn(),
    locator: jest.fn((selector) =>
      selector.startsWith("[aria-label")
        ? { filter: () => ({ first: () => column }) }
        : { first: () => ({}) },
    ),
  };
  return { page, button };
}
test("rejects arbitrary URL or a redirect before scanning", async () => {
  const { page } = mockPage();
  await expect(
    readThreadsConversation(page, "https://example.org/@seller/post/ABC"),
  ).rejects.toThrow("tidak valid");
  expect(page.goto).not.toHaveBeenCalled();
  page.url = () => "https://www.threads.com/login";
  await expect(readThreadsConversation(page, url)).rejects.toThrow("tidak terbuka");
});
test("preserves partial results when further scroll does not load", async () => {
  const { page } = mockPage();
  const timeout = new Error("timeout");
  timeout.name = "TimeoutError";
  page.waitForFunction.mockResolvedValueOnce(true).mockRejectedValueOnce(timeout);
  page.evaluate
    .mockResolvedValueOnce({ items: [root], empty: false })
    .mockResolvedValueOnce({ y: 0, count: 1 })
    .mockResolvedValueOnce({ items: [root], empty: false });
  const result = await readThreadsConversation(page, url);
  expect(result.results).toEqual([root]);
  expect(result.reason).toMatch(/batas waktu/);
  expect(result.expansions).toBe(0);
});
test("retains the read results if an expansion button disappears", async () => {
  const { page, button } = mockPage({ buttonCount: 1 });
  const error = new Error("timeout");
  error.name = "TimeoutError";
  button.evaluate.mockRejectedValue(error);
  page.waitForFunction.mockResolvedValueOnce(true);
  page.evaluate
    .mockResolvedValueOnce({ items: [root], empty: false })
    .mockResolvedValueOnce({ items: [root], empty: false });
  const result = await readThreadsConversation(page, url);
  expect(result.results).toEqual([root]);
  expect(result.reason).toMatch(/batas waktu/);
  expect(button.click).not.toHaveBeenCalled();
});
test("retains newly loaded replies even if an expansion times out", async () => {
  const { page, button } = mockPage({ buttonCount: 1 });
  const timeout = new Error("timeout");
  timeout.name = "TimeoutError";
  page.waitForFunction.mockResolvedValueOnce(true).mockRejectedValueOnce(timeout);
  const reply = {
    ...root,
    url: "https://www.threads.com/@buyer/post/XYZ",
    author: "buyer",
    kind: "reply",
  };
  page.evaluate
    .mockResolvedValueOnce({ items: [root], empty: false })
    .mockResolvedValueOnce({ items: [root, reply], empty: false });
  const result = await readThreadsConversation(page, url);
  expect(button.click).toHaveBeenCalledTimes(1);
  expect(result.results).toEqual([root, reply]);
  expect(result.reason).toMatch(/tidak dapat dibuka/);
});
