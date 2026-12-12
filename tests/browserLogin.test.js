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

  test("getProfileInfo reads CurrentUserInitialData and /me avatar without fallback", async () => {
    const browser = new BrowserManager();
    const originalDocument = global.document;
    global.document = {
      title: "(12) Facebook",
      querySelector: jest.fn((selector) => {
        if (selector.includes("Tindakan foto profil")) {
          return {
            href: { baseVal: "https://scontent.fbpn2-1.fna.fbcdn.net/avatar.jpg" },
          };
        }
        return null;
      }),
      querySelectorAll: jest.fn((selector) => {
        if (selector === "script:not([src])") {
          return [
            {
              textContent:
                '"CurrentUserInitialData",[],{"ACCOUNT_ID":"61593170133746","NAME":"Vardhana Kusuma"}',
            },
          ];
        }
        return [];
      }),
    };
    browser.page = {
      url: () => "https://www.facebook.com/profile.php?id=61593170133746",
      locator: () => ({ first: () => ({ waitFor: async () => {} }) }),
      evaluate: jest.fn((fn, arg) => fn(arg)),
    };

    try {
      await expect(browser.getProfileInfo()).resolves.toEqual({
        name: "Vardhana Kusuma",
        pic: "https://scontent.fbpn2-1.fna.fbcdn.net/avatar.jpg",
      });
    } finally {
      global.document = originalDocument;
    }
  });

  test("getProfileInfo returns null when CurrentUserInitialData is absent (no title/H1 fallback)", async () => {
    const browser = new BrowserManager();
    const originalDocument = global.document;
    global.document = {
      title: "Fallback Title | Facebook",
      querySelector: jest.fn(() => ({ innerText: "Fallback H1 Name" })),
      querySelectorAll: jest.fn().mockReturnValue([]),
    };
    browser.page = {
      url: () => "https://www.facebook.com/me",
      locator: () => ({ first: () => ({ waitFor: async () => {} }) }),
      evaluate: jest.fn((fn, arg) => fn(arg)),
    };

    try {
      await expect(browser.getProfileInfo()).resolves.toBeNull();
    } finally {
      global.document = originalDocument;
    }
  });
});
