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

  test("AccountController.loginAccount refuses to link when profileInfo is null or generic fallback name", async () => {
    for (const badProfile of [null, { name: "" }, { name: "User" }, { name: "Facebook" }]) {
      let AccountController;
      let updateCalls;
      const close = jest.fn().mockResolvedValue(undefined);
      jest.isolateModules(() => {
        updateCalls = [];
        jest.doMock("../src/web/services/dataService", () => ({
          getAccounts: jest
            .fn()
            .mockResolvedValue([
              { id: "acc1", name: "Acc 1", profile: "profiles/acc1", linked: false },
            ]),
          updateAccount: jest.fn(async (id, updater) => {
            const acc = { id, linked: true };
            updater(acc);
            updateCalls.push(acc);
          }),
        }));
        jest.doMock("../src/web/services/queueService", () => ({
          isAnyRunning: jest.fn(() => false),
          setExternalBusy: jest.fn(),
        }));
        jest.doMock("../src/core/browserManager", () =>
          jest.fn().mockImplementation(() => ({
            page: { goto: jest.fn().mockResolvedValue(undefined) },
            init: jest.fn().mockResolvedValue(undefined),
            waitForLogin: jest.fn().mockResolvedValue({ success: true }),
            getProfileInfo: jest.fn().mockResolvedValue(badProfile),
            close,
          })),
        );
        AccountController = require("../src/web/controllers/AccountController");
      });

      const res = {
        headersSent: false,
        statusCode: 200,
        body: null,
        status(code) {
          this.statusCode = code;
          return this;
        },
        json(payload) {
          this.body = payload;
          return this;
        },
      };
      await AccountController.loginAccount({ params: { id: "acc1" } }, res);
      expect(res.statusCode).toBe(409);
      expect(updateCalls).toEqual([{ id: "acc1", linked: false }]);
      expect(close).toHaveBeenCalledTimes(1);
    }
  }, 15000);
});
