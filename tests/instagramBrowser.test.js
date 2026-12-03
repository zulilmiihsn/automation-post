const {
  getInstagramUsername,
  isInstagramLoginUrl,
  isInstagramUrl,
  normalizeInstagramPostUrl,
  normalizeInstagramThreadUrl,
  parseCount,
  publishInstagramPost,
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
    expect(normalizeInstagramPostUrl("https://facebook.com/p/ABC")).toBeNull();
    expect(normalizeInstagramThreadUrl("https://www.instagram.com/direct/t/42/?x=1")).toBe(
      "https://www.instagram.com/direct/t/42/",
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

  test("parses counts with Indonesian separators", () => {
    expect(parseCount("1.234 likes")).toBe(1234);
    expect(parseCount("2,5 rb")).toBe(2500);
    expect(parseCount("")).toBeNull();
  });

  test("publishes only when a new profile permalink appears", async () => {
    const asLocator = (value) => ({ ...value, first: () => value });
    let typed = "";
    let profileReads = 0;
    let shareClicked = false;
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
        return profileReads === 1 ? ["/p/old/"] : ["/p/old/", "/p/new/"];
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
      goto: async () => {},
      waitForTimeout: async () => {},
      keyboard: {
        insertText: async (value) => {
          typed = value;
        },
      },
      locator: (selector) => {
        if (
          selector.includes('aria-label="Create"') ||
          selector.includes('role="button"') ||
          selector.includes("New post")
        ) {
          return asLocator({ count: async () => 1, click: async () => {} });
        }
        if (selector.includes('type="file"')) return asLocator(fileInput);
        if (selector.includes("textarea")) return asLocator(captionBox);
        if (selector.includes("Share") || selector.includes("Bagikan")) return asLocator(share);
        if (selector.includes("/p/")) return asLocator(postLinks);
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
    expect(result).toEqual({
      status: "published",
      postUrl: "https://www.instagram.com/shop/p/new/",
    });
  });
});
