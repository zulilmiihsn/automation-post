const {
  SELECTORS,
  X_EXTRACT_TOAST_POST_URL_JS,
  X_PAGE_STATE_JS,
  X_SEARCH_TWEETS_JS,
  getXUsername,
  isValidXUsername,
  isXChallengeUrl,
  isXLoggedIn,
  isXLoginUrl,
  isXUrl,
  normalizeXPostUrl,
  normalizeXThreadUrl,
  normalizeXUsername,
  publishXPost,
  replyToXPost,
  scoreXBuyerIntent,
  searchXBuyerPosts,
} = require("../src/services/xBrowser");
const { evalInDom, makeNode } = require("./helpers/threadsDmTestHarness");

function makeAuthenticatedPage({
  url = "https://x.com/home",
  composerText = "",
  composerCount = 1,
  toastHref = "https://x.com/tokomotor/status/999000111222",
  challengeDom = false,
  loginStatus = 200,
  loginFinalUrl = "https://x.com/home",
  events = [],
  replyInlineCount = 1,
  tweetRows = [],
  postRowsAfterClick = null,
  replyRowsAfterClick = null,
} = {}) {
  const state = {
    url,
    composerText,
    composerCount,
    filesAttached: [],
    tweetClicks: 0,
    replyClicks: 0,
    inserted: [],
    toastVisible: false,
    tweetRows: [...tweetRows],
  };

  const composer = {
    count: async () => state.composerCount,
    first: () => composer,
    waitFor: async () => {},
    click: async () => {
      events.push("composerClick");
    },
    evaluate: async (fn) => fn({ innerText: state.composerText }),
  };

  const fileInput = {
    count: async () => 1,
    first: () => fileInput,
    setInputFiles: async (filePath) => {
      events.push("attachFile");
      state.filesAttached.push(filePath);
    },
  };

  const tweetButton = {
    count: async () => 1,
    first: () => tweetButton,
    isDisabled: async () => false,
    getAttribute: async () => null,
    click: async () => {
      events.push("clickSubmit");
      state.tweetClicks += 1;
      state.composerText = "";
      state.toastVisible = true;
      if (Array.isArray(postRowsAfterClick)) {
        state.tweetRows = [...postRowsAfterClick];
      }
    },
  };

  const replyInlineButton = {
    count: async () => replyInlineCount,
    first: () => replyInlineButton,
    isDisabled: async () => false,
    getAttribute: async () => null,
    click: async () => {
      events.push("clickReply");
      state.replyClicks += 1;
      state.composerText = "";
      state.toastVisible = true;
      if (Array.isArray(replyRowsAfterClick)) {
        state.tweetRows = [...replyRowsAfterClick];
      }
    },
  };

  return {
    state,
    url: () => state.url,
    isClosed: () => false,
    context: () => ({
      request: {
        get: async () => ({
          status: () => loginStatus,
          url: () => loginFinalUrl,
        }),
      },
    }),
    goto: async (nextUrl) => {
      events.push(`goto:${nextUrl}`);
      state.url = nextUrl;
    },
    waitForTimeout: async () => {},
    keyboard: {
      insertText: async (text) => {
        events.push("insertText");
        state.inserted.push(text);
        state.composerText += text;
      },
    },
    locator: (selector) => {
      if (selector === SELECTORS.composer) return composer;
      if (selector === SELECTORS.fileInput) return fileInput;
      if (selector === SELECTORS.tweetButton) return tweetButton;
      if (selector === SELECTORS.tweetButtonInline) return replyInlineButton;
      if (selector === SELECTORS.tweetArticle) {
        return { first: () => ({ waitFor: async () => {} }) };
      }
      return {
        count: async () => 0,
        first: () => ({ count: async () => 0, waitFor: async () => {} }),
      };
    },
    evaluate: async (script) => {
      const code = String(script);
      if (code.includes("/*X_PAGE_STATE*/")) {
        return { challengeRequired: challengeDom, loginRequired: false };
      }
      if (code.includes("/*X_EXTRACT_TOAST_POST_URL*/")) {
        return state.toastVisible
          ? { hasToast: true, href: toastHref, text: "Your post was sent." }
          : { hasToast: false, href: null, text: "" };
      }
      if (code.includes("/*X_SEARCH_TWEETS*/")) {
        return state.tweetRows;
      }
      return null;
    },
  };
}

describe("X browser helpers", () => {
  test("validates HTTPS X/Twitter URLs, login URLs, and challenge URLs strictly", () => {
    expect(isXUrl("https://x.com/home")).toBe(true);
    expect(isXUrl("https://twitter.com/user/status/123")).toBe(true);
    expect(isXUrl("https://mobile.x.com/messages/123")).toBe(true);
    expect(isXUrl("http://x.com/home")).toBe(false);
    expect(isXUrl("https://x.com.evil.com/home")).toBe(false);
    expect(isXUrl("https://notx.com/home")).toBe(false);

    expect(isXLoginUrl("https://x.com/login")).toBe(true);
    expect(isXLoginUrl("https://x.com/i/flow/login")).toBe(true);
    expect(isXLoginUrl("https://x.com/i/jf/onboarding/web?mode=login")).toBe(true);
    expect(isXLoginUrl("https://x.com/account/access")).toBe(true);
    expect(isXLoginUrl("https://x.com/i/flow/consent")).toBe(true);
    expect(isXLoginUrl("https://x.com/home")).toBe(false);

    expect(isXChallengeUrl("https://x.com/account/access")).toBe(true);
    expect(isXChallengeUrl("https://x.com/i/flow/verify")).toBe(true);
    expect(isXChallengeUrl("https://x.com/i/flow/challenge")).toBe(true);
    expect(isXChallengeUrl("https://x.com/i/flow/login")).toBe(false);
  });

  test("normalizes X usernames, post URLs, and DM thread URLs strictly", () => {
    expect(normalizeXUsername(" @Motor_Berau ")).toBe("motor_berau");
    expect(isValidXUsername("@Motor_Berau")).toBe(true);
    expect(isValidXUsername("a123456789012345")).toBe(false);
    expect(isValidXUsername("bad-handle")).toBe(false);
    expect(isValidXUsername("")).toBe(false);

    expect(normalizeXPostUrl("https://twitter.com/Alice_99/status/1899912345?s=20")).toBe(
      "https://x.com/alice_99/status/1899912345",
    );
    expect(normalizeXPostUrl("/Bob/status/123456789/")).toBe("https://x.com/bob/status/123456789");
    expect(normalizeXPostUrl("https://x.com/alice/status/notanumber")).toBeNull();
    expect(normalizeXPostUrl("https://x.com/i/status/123456")).toBeNull();
    expect(normalizeXPostUrl("https://evil.com/alice/status/123456")).toBeNull();
    expect(normalizeXPostUrl("http://x.com/alice/status/123456")).toBeNull();

    expect(normalizeXThreadUrl("https://x.com/messages/12345-67890/")).toBe(
      "https://x.com/messages/12345-67890",
    );
    expect(normalizeXThreadUrl("/messages/conv_abc123?foo=1")).toBe(
      "https://x.com/messages/conv_abc123",
    );
    expect(normalizeXThreadUrl("https://x.com/messages/compose")).toBeNull();
    expect(normalizeXThreadUrl("https://x.com/messages/settings")).toBeNull();
    expect(normalizeXThreadUrl("https://x.com/messages/requests")).toBeNull();
    expect(normalizeXThreadUrl("https://x.com/messages/media")).toBeNull();
    expect(normalizeXThreadUrl("https://x.com/messages/ab")).toBeNull();
    expect(normalizeXThreadUrl("https://evil.com/messages/12345-67890")).toBeNull();
  });

  test("scores Indonesian and English buyer intent with query hits", () => {
    const strong = scoreXBuyerIntent(
      "WTB cari Honda Vario 160 bekas harga masuk akal, siap COD Berau",
      "vario 160 berau",
    );
    expect(strong.buyerScore).toBeGreaterThanOrEqual(70);
    expect(strong.matchedKeywords).toEqual(
      expect.arrayContaining(["wtb", "cari", "bekas", "harga", "cod", "vario", "160", "berau"]),
    );

    const negated = scoreXBuyerIntent("Lagi santai bukan cari motor ya guys", "motor");
    expect(negated.matchedKeywords).not.toContain("cari");

    const unrelated = scoreXBuyerIntent("Selamat pagi cuaca cerah sekali hari ini", "vario");
    expect(unrelated).toEqual({ buyerScore: 0, matchedKeywords: [] });
  });

  test("reads signed-in username from AppTabBar_Profile_Link and fails closed if missing or reserved", async () => {
    const okPage = {
      url: () => "https://x.com/home",
      waitForTimeout: async () => {},
      evaluate: async () => ({ challengeRequired: false, loginRequired: false }),
      locator: (selector) => {
        expect(selector).toBe(SELECTORS.profileLink);
        return { evaluateAll: async () => ["/TokoMotor_1"] };
      },
    };
    await expect(getXUsername(okPage)).resolves.toBe("tokomotor_1");

    const reservedPage = {
      url: () => "https://x.com/home",
      evaluate: async () => ({ challengeRequired: false, loginRequired: false }),
      locator: () => ({ evaluateAll: async () => ["/home"] }),
    };
    await expect(getXUsername(reservedPage)).rejects.toMatchObject({
      code: "X_USERNAME_UNRESOLVED",
    });
  });

  test("isXLoggedIn rejects login URL, root landing redirect, and missing auth_token cookie", async () => {
    const onLoginPage = makeAuthenticatedPage({
      url: "https://x.com/i/flow/login",
      loginStatus: 200,
      loginFinalUrl: "https://x.com/",
    });
    await expect(isXLoggedIn(onLoginPage)).resolves.toBe(false);

    const bouncedToRoot = makeAuthenticatedPage({
      url: "https://x.com/",
      loginStatus: 200,
      loginFinalUrl: "https://x.com/",
    });
    await expect(isXLoggedIn(bouncedToRoot)).resolves.toBe(false);

    const missingCookie = {
      url: () => "https://x.com/home",
      isClosed: () => false,
      context: () => ({
        cookies: async () => [{ name: "guest_id", value: "v1" }],
        request: {
          get: async () => ({ status: () => 200, url: () => "https://x.com/home" }),
        },
      }),
    };
    await expect(isXLoggedIn(missingCookie)).resolves.toBe(false);

    const validSession = {
      url: () => "https://x.com/home",
      isClosed: () => false,
      context: () => ({
        cookies: async () => [{ name: "auth_token", value: "secret-token" }],
        request: {
          get: async () => ({ status: () => 200, url: () => "https://x.com/home" }),
        },
      }),
    };
    await expect(isXLoggedIn(validSession)).resolves.toBe(true);
  });

  test("publishXPost publishes successfully with optional image and verifies unique new tweet permalink", async () => {
    const events = [];
    const postText = "Honda Beat 2023 mulus surat lengkap - Rp15.500.000";
    const page = makeAuthenticatedPage({
      events,
      postRowsAfterClick: [
        {
          href: "/tokomotor/status/999000111222",
          author: "tokomotor",
          text: postText,
        },
      ],
    });

    const result = await publishXPost(page, {
      text: postText,
      imagePath: "assets/motor.jpg",
      username: "tokomotor",
    });

    expect(result).toEqual({
      delivered: true,
      deliveryVerified: true,
      postUrl: "https://x.com/tokomotor/status/999000111222",
    });
    expect(page.state.tweetClicks).toBe(1);
    expect(page.state.filesAttached).toHaveLength(1);
    expect(events).toEqual([
      "goto:https://x.com/compose/post",
      "attachFile",
      "composerClick",
      "insertText",
      "clickSubmit",
    ]);
  });

  test("publishXPost ignores toast-only proof and excludes pre-existing baseline tweets with identical text", async () => {
    const postText = "Honda Beat 2023 mulus surat lengkap";
    const baselineRow = {
      href: "/tokomotor/status/111000111000",
      author: "tokomotor",
      text: postText,
    };
    const toastOnlyPage = makeAuthenticatedPage({
      toastHref: "https://x.com/tokomotor/status/999000111222",
      tweetRows: [baselineRow],
    });
    const unverified = await publishXPost(toastOnlyPage, {
      text: postText,
      username: "tokomotor",
    });
    expect(unverified).toEqual({
      delivered: true,
      deliveryVerified: false,
      postUrl: null,
    });

    const newRowPage = makeAuthenticatedPage({
      toastHref: "https://x.com/tokomotor/status/888888888888",
      tweetRows: [baselineRow],
      postRowsAfterClick: [
        baselineRow,
        {
          href: "/tokomotor/status/222000222000",
          author: "tokomotor",
          text: postText,
        },
      ],
    });
    const verified = await publishXPost(newRowPage, {
      text: postText,
      username: "tokomotor",
    });
    expect(verified).toEqual({
      delivered: true,
      deliveryVerified: true,
      postUrl: "https://x.com/tokomotor/status/222000222000",
    });
  });

  test("publishXPost fails closed before reserve when baseline tweet read throws", async () => {
    let reserved = false;
    const page = makeAuthenticatedPage();
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      if (String(script).includes("/*X_SEARCH_TWEETS*/")) {
        throw new Error("DOM detached");
      }
      return origEval(script);
    };
    await expect(
      publishXPost(page, {
        text: "Posting baru",
        username: "tokomotor",
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
      }),
    ).rejects.toMatchObject({ code: "X_POST_BASELINE_UNREADABLE", submitted: false });
    expect(reserved).toBe(false);
    expect(page.state.tweetClicks).toBe(0);
  });

  test("publishXPost fails closed when composer is not empty", async () => {
    const page = makeAuthenticatedPage({ composerText: "Draft lama belum dihapus" });
    await expect(
      publishXPost(page, { text: "Posting baru", username: "tokomotor" }),
    ).rejects.toMatchObject({ code: "X_COMPOSER_NOT_EMPTY" });
    expect(page.state.tweetClicks).toBe(0);
    expect(page.state.inserted).toEqual([]);
  });

  test("publishXPost fails closed on challenge URL or challenge DOM", async () => {
    const challengeUrlPage = makeAuthenticatedPage({
      url: "https://x.com/i/flow/challenge",
      loginFinalUrl: "https://x.com/i/flow/challenge",
    });
    await expect(publishXPost(challengeUrlPage, { text: "Posting baru" })).rejects.toMatchObject({
      code: "X_CHALLENGE_REQUIRED",
    });
    expect(challengeUrlPage.state.tweetClicks).toBe(0);

    const challengeDomPage = makeAuthenticatedPage({ challengeDom: true });
    await expect(publishXPost(challengeDomPage, { text: "Posting baru" })).rejects.toMatchObject({
      code: "X_CHALLENGE_REQUIRED",
    });
    expect(challengeDomPage.state.tweetClicks).toBe(0);
  });

  test("searchXBuyerPosts extracts, dedupes, excludes ownUsername, and scores buyer tweets", async () => {
    const page = makeAuthenticatedPage({
      tweetRows: [
        {
          href: "/own_shop/status/111111",
          author: "own_shop",
          text: "WTB cari vario bekas",
        },
        {
          href: "/buyer_a/status/222222",
          author: "buyer_a",
          text: "Ada yang jual vario bekas? Butuh cepat siap COD",
        },
        {
          href: "/buyer_a/status/222222",
          author: "buyer_a",
          text: "Duplicate entry",
        },
        {
          href: "/casual_b/status/333333",
          author: "casual_b",
          text: "Cuaca bagus buat naik motor",
        },
      ],
    });

    const results = await searchXBuyerPosts(page, {
      query: "vario bekas",
      limit: 10,
      ownUsername: "@Own_Shop",
    });

    expect(page.state.url).toBe("https://x.com/search?q=vario%20bekas&f=live");
    expect(results).toHaveLength(2);
    expect(results[0]).toMatchObject({
      postUrl: "https://x.com/buyer_a/status/222222",
      author: "buyer_a",
    });
    expect(results[0].buyerScore).toBeGreaterThan(results[1].buyerScore);
    expect(results[0].matchedKeywords).toEqual(
      expect.arrayContaining(["ada yang jual", "butuh", "cod", "vario", "bekas"]),
    );
  });

  test("X DOM scripts extract tweets and detect challenge state inside node:vm", () => {
    const root = makeNode({
      children: [
        makeNode({
          tag: "article",
          attrs: { "data-testid": "tweet" },
          children: [
            makeNode({
              tag: "a",
              attrs: { href: "/buyer99/status/888777666" },
              children: [makeNode({ tag: "time", text: "2m" })],
            }),
            makeNode({
              tag: "div",
              attrs: { "data-testid": "tweetText" },
              text: "WTB Honda Scoopy bekas area Berau",
            }),
          ],
        }),
        makeNode({
          tag: "div",
          attrs: { "data-testid": "toast" },
          children: [
            makeNode({
              tag: "a",
              attrs: { href: "/toko/status/123123123" },
              text: "View",
            }),
          ],
        }),
      ],
    });

    const tweets = evalInDom(root, X_SEARCH_TWEETS_JS);
    expect(tweets).toEqual([
      {
        href: "/buyer99/status/888777666",
        author: "buyer99",
        text: "WTB Honda Scoopy bekas area Berau",
      },
    ]);

    const toast = evalInDom(root, X_EXTRACT_TOAST_POST_URL_JS);
    expect(toast).toMatchObject({ hasToast: true, href: "/toko/status/123123123" });

    const challengeRoot = makeNode({
      children: [
        makeNode({
          tag: "iframe",
          attrs: { src: "https://client-api.arkoselabs.com/fc/gc/" },
        }),
      ],
    });
    expect(evalInDom(challengeRoot, X_PAGE_STATE_JS)).toMatchObject({ challengeRequired: true });
  });

  test("replyToXPost reserves BEFORE typing and verifies unique new reply URL", async () => {
    const events = [];
    const submittedFlags = [];
    const targetUrl = "https://x.com/buyer1/status/555666777";
    const replyText = "Halo kak, unit masih ready silakan DM ya";
    const page = makeAuthenticatedPage({
      url: targetUrl,
      toastHref: "https://x.com/tokomotor/status/555666999",
      tweetRows: [
        { href: "/buyer1/status/555666777", author: "buyer1", text: "Cari motor bekas" },
      ],
      replyRowsAfterClick: [
        { href: "/buyer1/status/555666777", author: "buyer1", text: "Cari motor bekas" },
        { href: "/tokomotor/status/555666999", author: "tokomotor", text: replyText },
      ],
      events,
    });

    const result = await replyToXPost(page, {
      postUrl: targetUrl,
      text: replyText,
      username: "tokomotor",
      beforeSubmit: async () => {
        events.push("reserve");
        return true;
      },
      onSubmitted: async (deliveryVerified) => {
        events.push("onSubmitted");
        submittedFlags.push(deliveryVerified);
        return true;
      },
    });

    expect(result).toEqual({
      delivered: true,
      deliveryVerified: true,
      replyUrl: "https://x.com/tokomotor/status/555666999",
    });
    expect(submittedFlags).toEqual([true]);
    expect(page.state.replyClicks).toBe(1);
    expect(events.indexOf("reserve")).toBeLessThan(events.indexOf("insertText"));
    expect(events.indexOf("insertText")).toBeLessThan(events.indexOf("clickReply"));
    expect(events.indexOf("clickReply")).toBeLessThan(events.indexOf("onSubmitted"));
  });

  test("replyToXPost throws before reserve when baseline tweets are unreadable and ignores toast-only proof", async () => {
    let reserved = false;
    const targetUrl = "https://x.com/buyer1/status/555666777";
    const unreadablePage = makeAuthenticatedPage({ url: targetUrl });
    const origEval = unreadablePage.evaluate;
    unreadablePage.evaluate = async (script) => {
      if (String(script).includes("/*X_SEARCH_TWEETS*/")) {
        throw new Error("evaluate crashed");
      }
      return origEval(script);
    };
    await expect(
      replyToXPost(unreadablePage, {
        postUrl: targetUrl,
        text: "Halo kak",
        username: "tokomotor",
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toMatchObject({ code: "X_REPLY_BASELINE_UNREADABLE", submitted: false });
    expect(reserved).toBe(false);
    expect(unreadablePage.state.replyClicks).toBe(0);

    const toastOnlyPage = makeAuthenticatedPage({
      url: targetUrl,
      toastHref: "https://x.com/tokomotor/status/555666999",
      tweetRows: [
        { href: "/buyer1/status/555666777", author: "buyer1", text: "Cari motor bekas" },
      ],
    });
    const flags = [];
    const res = await replyToXPost(toastOnlyPage, {
      postUrl: targetUrl,
      text: "Halo kak",
      username: "tokomotor",
      beforeSubmit: async () => true,
      onSubmitted: async (verified) => {
        flags.push(verified);
        return true;
      },
    });
    expect(res).toEqual({
      delivered: true,
      deliveryVerified: false,
      replyUrl: null,
    });
    expect(flags).toEqual([false]);
  });

  test("publishXPost fails closed when page state evaluation throws or submit disabled check throws", async () => {
    const evalFailPage = makeAuthenticatedPage();
    const origEval = evalFailPage.evaluate;
    evalFailPage.evaluate = async (script) => {
      if (String(script).includes("/*X_PAGE_STATE*/")) throw new Error("page eval failed");
      return origEval(script);
    };
    await expect(
      publishXPost(evalFailPage, { text: "Posting baru", username: "tokomotor" }),
    ).rejects.toMatchObject({ code: "X_CHALLENGE_REQUIRED" });

    const disabledFailPage = makeAuthenticatedPage();
    const origLocator = disabledFailPage.locator;
    disabledFailPage.locator = (selector) => {
      const loc = origLocator(selector);
      if (selector === SELECTORS.tweetButton) {
        return {
          ...loc,
          first: () => ({
            ...loc.first(),
            isDisabled: async () => {
              throw new Error("button detached");
            },
          }),
        };
      }
      return loc;
    };
    await expect(
      publishXPost(disabledFailPage, { text: "Posting baru", username: "tokomotor" }),
    ).rejects.toMatchObject({ code: "X_SUBMIT_BUTTON_DISABLED" });
  });

  test("replyToXPost stops before typing when reservation is blocked", async () => {
    const events = [];
    const page = makeAuthenticatedPage({ events });
    await expect(
      replyToXPost(page, {
        postUrl: "https://x.com/buyer1/status/555666777",
        text: "Halo kak",
        beforeSubmit: async () => {
          events.push("reserveBlocked");
          return false;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toMatchObject({ code: "X_REPLY_ATTEMPT_BLOCKED" });
    expect(page.state.inserted).toEqual([]);
    expect(page.state.replyClicks).toBe(0);
    expect(events).not.toContain("insertText");
  });

  test("replyToXPost fails closed when page URL does not match target postUrl", async () => {
    let reserved = false;
    const page = makeAuthenticatedPage();
    page.goto = async () => {
      page.state.url = "https://x.com/otheruser/status/999999999";
    };

    await expect(
      replyToXPost(page, {
        postUrl: "https://x.com/buyer1/status/555666777",
        text: "Halo kak",
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toMatchObject({ code: "X_REPLY_URL_MISMATCH" });

    expect(reserved).toBe(false);
    expect(page.state.inserted).toEqual([]);
    expect(page.state.replyClicks).toBe(0);
  });
});
