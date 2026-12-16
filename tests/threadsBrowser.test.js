const {
  attachImage,
  findNewProfilePost,
  getThreadsUsername,
  isThreadsLoggedIn,
  isThreadsLoginUrl,
  isThreadsUrl,
  selectThreadsTopic,
  waitForPublishEvidence,
} = require("../src/services/threadsBrowser");

describe("Threads browser helpers", () => {
  test("verifies a new profile link without accepting an older matching post", async () => {
    const old = "https://www.threads.com/@user/post/old";
    const fresh = "https://www.threads.com/@user/post/new";
    const page = {
      goto: jest.fn(),
      waitForFunction: jest.fn().mockResolvedValue({ jsonValue: async () => fresh }),
    };
    await expect(
      findNewProfilePost(page, "Test post", { username: "user", links: [old] }),
    ).resolves.toEqual({ postUrl: fresh, reason: null });
    expect(page.goto).toHaveBeenCalledWith("https://www.threads.com/@user", expect.any(Object));
    expect(page.waitForFunction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ oldLinks: [old] }),
      expect.any(Object),
    );
    await expect(findNewProfilePost(page, "Test post", null)).resolves.toEqual({
      postUrl: null,
      reason: "profile-baseline-missing",
    });
  });

  test("records whether profile navigation or post search failed", async () => {
    const log = { warn: jest.fn() };
    const timeout = Object.assign(new Error("Waiting for post timed out"), {
      name: "TimeoutError",
    });
    const page = {
      isClosed: () => false,
      goto: jest.fn(),
      waitForFunction: jest.fn().mockRejectedValue(timeout),
    };
    await expect(
      findNewProfilePost(page, "text", { username: "user", links: [] }, log),
    ).resolves.toEqual({ postUrl: null, reason: "profile-post-not-found-before-timeout" });
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("profile-search"));
    page.goto.mockRejectedValue(new Error("Navigation failed"));
    await expect(
      findNewProfilePost(page, "text", { username: "user", links: [] }, log),
    ).resolves.toEqual({ postUrl: null, reason: "profile-navigation-failed" });
    expect(page.goto).toHaveBeenCalledTimes(2);
  });

  test("selects a matching topic option and verifies its value", async () => {
    const input = {
      count: jest.fn().mockResolvedValue(1),
      fill: jest.fn(),
      inputValue: jest.fn().mockResolvedValue("Berau"),
    };
    const option = { waitFor: jest.fn(), click: jest.fn() };
    const page = {
      getByText: jest.fn(),
      getByRole: jest.fn(() => ({ filter: () => ({ first: () => option }) })),
    };
    const dialog = { locator: () => ({ first: () => input }) };
    await selectThreadsTopic(page, dialog, "Berau");
    expect(input.fill).toHaveBeenCalledWith("Berau");
    expect(option.click).toHaveBeenCalled();
    expect(option.waitFor).toHaveBeenCalledWith({ state: "hidden", timeout: 5000 });
    input.inputValue.mockResolvedValue("");
    await expect(selectThreadsTopic(page, dialog, "Berau")).rejects.toThrow(
      "tidak berhasil dipilih",
    );
  });

  test("keeps a missing publish confirmation unverified with a specific reason", async () => {
    const timeout = Object.assign(new Error("timeout"), { name: "TimeoutError" });
    const waitFor = jest.fn().mockRejectedValue(timeout);
    const page = { isClosed: () => false, waitForFunction: waitFor };
    const log = { warn: jest.fn() };
    await expect(
      waitForPublishEvidence(page, "text", { username: "user", links: [] }, log),
    ).resolves.toEqual({ status: "unverified", reason: "publish-confirmation-timeout" });
    expect(waitFor).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("publish-confirmation-timeout"));
  });

  test("treats a browser closing after submission as unverified", async () => {
    await expect(waitForPublishEvidence({ isClosed: () => true }, "test")).resolves.toEqual({
      status: "unverified",
      reason: "browser-closed-after-submit",
    });
  });

  test("fails instead of posting text-only when an image input is missing", async () => {
    const dialog = {
      locator: () => ({
        first: () => ({
          setInputFiles: jest.fn().mockRejectedValue(new Error("Input tidak ditemukan")),
        }),
      }),
    };
    await expect(attachImage({}, dialog, "image.png")).rejects.toThrow("Input tidak ditemukan");
  });

  test("reads verified sidebar profile link via unified throwing reader without navigating", async () => {
    const makeNavPage = (href) => {
      const profileLink = {
        waitFor: jest.fn().mockResolvedValue(undefined),
        getAttribute: jest.fn().mockResolvedValue(href),
      };
      return {
        url: () => "https://www.threads.com/",
        goto: jest.fn(),
        locator: jest.fn(() => ({
          first: () => ({
            getByRole: jest.fn(() => profileLink),
          }),
        })),
      };
    };

    const okPage = makeNavPage("/@account");
    await expect(getThreadsUsername(okPage)).resolves.toBe("account");
    expect(okPage.locator).toHaveBeenCalledWith('[role="navigation"]');
    expect(okPage.goto).not.toHaveBeenCalled();

    const invalidHrefPage = makeNavPage("/@account/post/123");
    await expect(getThreadsUsername(invalidHrefPage)).rejects.toThrow(
      "Identitas profil Threads tidak dapat dipastikan.",
    );

    const missingHrefPage = makeNavPage(null);
    await expect(getThreadsUsername(missingHrefPage)).rejects.toThrow(
      "Identitas profil Threads tidak dapat dipastikan.",
    );
  });

  test("recognizes Threads domains", () => {
    expect(isThreadsUrl("https://www.threads.com/")).toBe(true);
    expect(isThreadsUrl("https://www.threads.net/@user/post/123")).toBe(true);
    expect(isThreadsUrl("https://www.facebook.com/")).toBe(false);
  });

  test("recognizes login and challenge URLs", () => {
    expect(isThreadsLoginUrl("https://www.threads.com/login")).toBe(true);
    expect(isThreadsLoginUrl("https://www.instagram.com/accounts/login/")).toBe(true);
    expect(isThreadsLoginUrl("https://www.threads.com/@user")).toBe(false);
  });

  test("returns false for a missing page", async () => {
    await expect(isThreadsLoggedIn(null)).resolves.toBe(false);
  });

  test("uses the authenticated settings endpoint instead of feed profile links", async () => {
    const makePage = (finalUrl, status = 200) => ({
      isClosed: () => false,
      context: () => ({
        request: {
          get: async () => ({
            status: () => status,
            url: () => finalUrl,
          }),
        },
      }),
    });

    await expect(isThreadsLoggedIn(makePage("https://www.threads.com/settings"))).resolves.toBe(
      true,
    );
    await expect(
      isThreadsLoggedIn(makePage("https://www.threads.com/login?next=%2Fsettings")),
    ).resolves.toBe(false);
    await expect(
      isThreadsLoggedIn(makePage("https://www.threads.com/settings", 500)),
    ).resolves.toBe(false);
  });
});
