const BrowserManager = require("../src/core/browserManager");

function browserFor(url, cookies, loginFields = 0) {
  const browser = new BrowserManager();
  browser.context = { cookies: jest.fn().mockResolvedValue(cookies) };
  browser.page = {
    isClosed: () => false,
    url: () => url,
    locator: (selector) =>
      selector.startsWith("input")
        ? { count: async () => loginFields }
        : { first: () => ({ isVisible: async () => true }) },
    waitForTimeout: async () => {},
    title: async () => "Facebook",
  };
  return browser;
}

describe("Facebook login verification", () => {
  test("accepts an authenticated session on the home page", async () => {
    const browser = browserFor("https://www.facebook.com/", [
      { name: "c_user", value: "123" },
      { name: "xs", value: "session" },
    ]);
    expect((await browser.waitForLogin(100)).success).toBe(true);
  });

  test.each([
    [
      "checkpoint",
      "https://www.facebook.com/checkpoint/",
      [
        { name: "c_user", value: "123" },
        { name: "xs", value: "session" },
      ],
      0,
    ],
    ["missing session", "https://www.facebook.com/", [], 0],
    [
      "login form",
      "https://www.facebook.com/",
      [
        { name: "c_user", value: "123" },
        { name: "xs", value: "session" },
      ],
      2,
    ],
  ])("does not accept %s as authenticated", async (_name, url, cookies, fields) => {
    const browser = browserFor(url, cookies, fields);
    expect((await browser.waitForLogin(5)).success).toBe(false);
  });
});
