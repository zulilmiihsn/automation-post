const {
  SELECTORS,
  clickExact,
  collectProfilePostLinks,
  getInstagramUsername,
  isInstagramLoginUrl,
  isInstagramUrl,
  normalizeInstagramPostUrl,
  normalizeInstagramThreadUrl,
  parseCount,
  publishInstagramPost,
  readInstagramMetrics,
} = require("../src/services/instagramBrowser");

describe("Instagram browser helpers", () => {
  test("validates only HTTPS Instagram URLs", () => {
    expect(isInstagramUrl("https://www.instagram.com/p/ABC/")).toBe(true);
    expect(isInstagramUrl("http://www.instagram.com/p/ABC/")).toBe(false);
    expect(isInstagramUrl("https://threads.com/@user/post/1")).toBe(false);
    expect(isInstagramLoginUrl("https://www.instagram.com/accounts/login/")).toBe(true);
    expect(isInstagramLoginUrl("https://www.instagram.com/shop/")).toBe(false);
  });

  test("normalizes post and thread permalinks", () => {
    expect(normalizeInstagramPostUrl("/p/ABC/?utm=x", "shop")).toBe(
      "https://www.instagram.com/shop/p/ABC/",
    );
    expect(normalizeInstagramPostUrl("/shop/p/ABC/", "shop")).toBe(
      "https://www.instagram.com/shop/p/ABC/",
    );
    expect(normalizeInstagramPostUrl("https://www.instagram.com/reel/XYZ/")).toBe(
      "https://www.instagram.com/reel/XYZ/",
    );
    expect(normalizeInstagramPostUrl("https://www.instagram.com/shop/reel/XYZ/", "shop")).toBe(
      "https://www.instagram.com/shop/reel/XYZ/",
    );
    expect(normalizeInstagramPostUrl("/lawan/p/ABC/", "saya")).toBeNull();
    expect(normalizeInstagramPostUrl("/lawan/reel/XYZ/", "saya")).toBeNull();
    expect(normalizeInstagramPostUrl("/lawan/p/ABC/")).toBe(
      "https://www.instagram.com/lawan/p/ABC/",
    );
    expect(normalizeInstagramPostUrl("https://facebook.com/p/ABC")).toBeNull();
    expect(normalizeInstagramThreadUrl("https://www.instagram.com/direct/t/42/?x=1")).toBe(
      "https://www.instagram.com/direct/t/42/",
    );
  });

  test("empty-profile regex rejects 10 posts / 120 kiriman and accepts true 0 posts", async () => {
    const makeProfilePage = (bodyText) => ({
      goto: async () => {},
      waitForTimeout: async () => {},
      locator: () => ({
        first: () => ({ waitFor: async () => {} }),
        evaluateAll: async () => [],
      }),
      evaluate: async (fn) => {
        const origDocument = global.document;
        global.document = { body: { innerText: bodyText } };
        try {
          return fn();
        } finally {
          global.document = origDocument;
        }
      },
    });

    await expect(collectProfilePostLinks(makeProfilePage("10 posts"), "shop")).rejects.toThrow(
      "baseline kosong tidak dipercaya",
    );
    await expect(collectProfilePostLinks(makeProfilePage("120 kiriman"), "shop")).rejects.toThrow(
      "baseline kosong tidak dipercaya",
    );
    await expect(
      collectProfilePostLinks(makeProfilePage("Profile\n0 posts\n5 followers"), "shop"),
    ).resolves.toEqual([]);
    await expect(collectProfilePostLinks(makeProfilePage("0 kiriman"), "shop")).resolves.toEqual(
      [],
    );
  });

  test("reads username from the settings sidebar without feed candidates", async () => {
    const page = {
      goto: async () => {},
      waitForTimeout: async () => {},
      evaluate: async () => [
        "/reels/",
        "/explore/",
        "/accounts/edit/",
        "/larisbanar/",
        "/larisbanar/",
      ],
    };
    await expect(getInstagramUsername(page)).resolves.toBe("larisbanar");
  });

  test("aborts before Share when the baseline profile cannot be read", async () => {
    let shareClicked = false;
    const page = {
      context: () => ({
        request: {
          get: async () => ({
            status: () => 200,
            url: () => "https://www.instagram.com/accounts/edit/",
          }),
        },
      }),
      goto: async () => {},
      waitForTimeout: async () => {},
      locator: (selector) => {
        if (selector.includes("/p/"))
          return {
            evaluateAll: async () => {
              throw new Error("profile baseline gagal");
            },
          };
        if (selector.includes("Share"))
          return {
            first: () => ({
              count: async () => 1,
              click: async () => {
                shareClicked = true;
              },
            }),
          };
        return { first: () => ({ count: async () => 0 }) };
      },
    };

    await expect(
      publishInstagramPost(page, {
        caption: "Jual motor bekas",
        imagePath: "assets/motor.jpg",
        username: "shop",
      }),
    ).rejects.toThrow("profile baseline gagal");
    expect(shareClicked).toBe(false);
  });

  test("requires a username before any submit", async () => {
    const page = {
      context: () => ({
        request: {
          get: async () => ({
            status: () => 200,
            url: () => "https://www.instagram.com/accounts/edit/",
          }),
        },
      }),
    };
    await expect(
      publishInstagramPost(page, { caption: "Jual motor", imagePath: "assets/motor.jpg" }),
    ).rejects.toThrow("Username Instagram wajib ada sebelum submit.");
  });

  test("reports an unavailable post instead of parsing empty counts", async () => {
    const page = {
      goto: async () => {},
      waitForTimeout: async () => {},
      waitForFunction: async () => {},
      evaluate: async () => true,
    };
    await expect(readInstagramMetrics(page, "https://www.instagram.com/p/ABC/")).rejects.toThrow(
      "tidak tersedia atau sudah dihapus",
    );
  });

  test("parses counts with Indonesian separators", () => {
    expect(parseCount("1.234 likes")).toBe(1234);
    expect(parseCount("2,5 rb")).toBe(2500);
    expect(parseCount("")).toBeNull();
  });

  test.each([
    ["skips an unrelated new post", "Posting dari HP", "published"],
    ["holds matching posts for manual verification", "Jual motor bekas", "unverified"],
  ])("%s", async (_scenario, otherCaption, status) => {
    const asLocator = (value) => ({ ...value, first: () => value });
    let typed = "";
    let profileReads = 0;
    let shareClicked = false;
    let currentUrl = "";
    const captionBox = {
      count: async () => 1,
      click: async () => {},
      inputValue: async () => typed,
    };
    const fileInput = { count: async () => 1, setInputFiles: async () => {} };
    const share = {
      count: async () => 1,
      click: async () => {
        shareClicked = true;
      },
    };
    const postLinks = {
      count: async () => 2,
      evaluateAll: async () => {
        profileReads += 1;
        return profileReads === 1 ? ["/p/old/"] : ["/p/old/", "/p/other/", "/p/new/"];
      },
    };
    const page = {
      context: () => ({
        request: {
          get: async () => ({
            status: () => 200,
            url: () => "https://www.instagram.com/accounts/edit/",
          }),
        },
      }),
      goto: async (url) => {
        currentUrl = url;
      },
      url: () => currentUrl,
      waitForTimeout: async () => {},
      keyboard: {
        insertText: async (value) => {
          typed = value;
        },
      },
      locator: (selector) => {
        if (selector.includes('type="file"')) return asLocator(fileInput);
        if (selector.includes("textarea")) return asLocator(captionBox);
        if (selector.includes("Share") || selector.includes("Bagikan")) return asLocator(share);
        if (selector.includes("/p/")) return asLocator(postLinks);
        if (selector === "main")
          return { innerText: async () => (currentUrl.endsWith("/other/") ? otherCaption : typed) };
        return asLocator({ count: async () => 0 });
      },
    };

    const result = await publishInstagramPost(page, {
      caption: "Jual motor bekas",
      imagePath: "assets/motor.jpg",
      username: "shop",
    });
    expect(shareClicked).toBe(true);
    expect(typed).toBe("Jual motor bekas");
    expect(result.status).toBe(status);
    if (status === "published") {
      expect(result.postUrl).toBe("https://www.instagram.com/shop/p/new/");
    } else {
      expect(result.postUrl).toBeUndefined();
    }
  });

  test("uses single verified selectors and fails closed when Share button is ambiguous", async () => {
    expect(typeof SELECTORS.next).toBe("string");
    expect(typeof SELECTORS.caption).toBe("string");
    expect(typeof SELECTORS.share).toBe("string");
    expect(typeof SELECTORS.composer).toBe("string");

    const page = {
      locator: () => ({
        count: async () => 2,
        first: () => ({ click: jest.fn() }),
      }),
    };
    await expect(clickExact(page, SELECTORS.share, { step: "composer Share" })).rejects.toThrow(
      "tidak ditemukan atau tidak unik (2)",
    );
  });
});
