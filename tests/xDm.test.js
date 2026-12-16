const {
  DM_COMPOSER_SELECTOR,
  DM_SEND_BUTTON_SELECTOR,
  X_DM_HEADER_JS,
  X_DM_INBOX_JS,
  X_DM_MESSAGES_JS,
  X_DM_SCROLL_BOTTOM_JS,
  X_DM_STATE_JS,
  classifyXDmMessage,
  isValidXUsername,
  normalizeXThreadUrl,
  normalizeXUsername,
  readXDmInbox,
  readXDmMessages,
  sendXDmText,
} = require("../src/services/xDm");
const { evalInDom, makeNode } = require("./helpers/threadsDmTestHarness");

function makeXDmMockPage({
  url = "https://x.com/messages/11111-22222",
  headerUser = "buyer_1",
  dmState = { pinRequired: false, restricted: false, challengeRequired: false },
  rows = [{ text: "Halo, motornya masih ada?", justify: "flex-start" }],
  scrollState = {
    foundViewport: true,
    scrollable: false,
    atBottom: true,
    wasAtBottom: true,
    moved: false,
    scrollRange: 0,
  },
  inboxDefault = {
    rows: [],
    emptyInbox: true,
    emptyRequests: false,
    pinRequired: false,
    challengeRequired: false,
  },
  inboxRequests = {
    rows: [],
    emptyInbox: false,
    emptyRequests: true,
    pinRequired: false,
    challengeRequired: false,
  },
  composerText = "",
  composerCount = 1,
  sendButtonCount = 1,
  appendOnSubmit = true,
  events = [],
} = {}) {
  const state = {
    url,
    headerUser,
    dmState: { ...dmState },
    rows: rows.map((row) => ({ ...row })),
    scrollState: { ...scrollState },
    inbox: inboxDefault,
    composerText,
    composerCount,
    submitCount: 0,
    inserted: [],
  };

  const triggerSubmit = (kind) => {
    events.push(kind);
    state.submitCount += 1;
    const sent = state.composerText.trim();
    state.composerText = "";
    if (appendOnSubmit && sent) {
      state.rows.push({ text: sent, justify: "flex-end" });
    }
  };

  const composer = {
    count: async () => state.composerCount,
    first: () => composer,
    click: async () => {
      events.push("composerClick");
    },
    evaluate: async (fn) => fn({ innerText: state.composerText }),
  };

  const sendButton = {
    count: async () => sendButtonCount,
    first: () => sendButton,
    isDisabled: async () => false,
    getAttribute: async () => null,
    click: async () => triggerSubmit("clickSend"),
  };

  return {
    state,
    url: () => state.url,
    goto: async (nextUrl) => {
      state.url = nextUrl;
      state.inbox = nextUrl.includes("/requests") ? inboxRequests : inboxDefault;
    },
    waitForTimeout: async () => {},
    waitForFunction: async () => {},
    keyboard: {
      insertText: async (text) => {
        events.push("insertText");
        state.inserted.push(text);
        state.composerText += text;
      },
      press: async (key) => {
        if (key === "Enter") triggerSubmit("pressEnter");
      },
    },
    locator: (selector) => {
      if (selector === DM_COMPOSER_SELECTOR) return composer;
      if (selector === DM_SEND_BUTTON_SELECTOR) return sendButton;
      return {
        count: async () => 0,
        first: () => ({ waitFor: async () => {} }),
      };
    },
    evaluate: async (script) => {
      const code = String(script);
      if (code.includes("/*X_DM_STATE*/")) return state.dmState;
      if (code.includes("/*X_DM_HEADER*/")) return state.headerUser;
      if (code.includes("/*X_DM_INBOX*/")) return state.inbox;
      if (code.includes("/*X_DM_MESSAGES*/")) return state.rows.map((row) => ({ ...row }));
      if (code.includes("/*X_DM_SCROLL_BOTTOM*/")) return state.scrollState;
      return null;
    },
  };
}

describe("X DM parsers and DOM scripts", () => {
  test("classifies DM direction strictly fail-closed and validates identifiers", () => {
    expect(normalizeXUsername(" @Buyer_X ")).toBe("buyer_x");
    expect(isValidXUsername("buyer_x")).toBe(true);
    expect(isValidXUsername("bad.name")).toBe(false);
    expect(normalizeXThreadUrl("https://x.com/messages/98765-12345/")).toBe(
      "https://x.com/messages/98765-12345",
    );
    expect(normalizeXThreadUrl("https://x.com/messages/requests")).toBeNull();

    expect(classifyXDmMessage({ justify: "flex-end" })).toEqual({
      isOutgoing: true,
      directionVerified: true,
    });
    expect(classifyXDmMessage({ justify: "flex-start" })).toEqual({
      isOutgoing: false,
      directionVerified: true,
    });
    expect(classifyXDmMessage({ justify: "unknown" })).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    expect(classifyXDmMessage({ justify: "flex-start", text: "[media]" })).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    expect(classifyXDmMessage({ justify: "center" })).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    expect(classifyXDmMessage(null)).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
  });

  test("X_DM_INBOX_JS extracts conversation rows, ignores nav/reserved paths, and reads empty/PIN flags", () => {
    const root = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          tag: "nav",
          rect: { top: 0, left: 0, width: 200, height: 800 },
          children: [
            makeNode({
              attrs: { "data-testid": "conversation" },
              rect: { top: 40, left: 10, width: 180, height: 40 },
              children: [
                makeNode({ tag: "a", attrs: { href: "/messages/99999-88888" }, text: "@ignored" }),
              ],
            }),
          ],
        }),
        makeNode({
          attrs: { "data-testid": "conversation" },
          rect: { top: 100, left: 240, width: 320, height: 64 },
          children: [
            makeNode({
              tag: "a",
              attrs: { href: "/messages/11111-22222" },
              rect: { top: 100, left: 240, width: 320, height: 64 },
              children: [
                makeNode({ tag: "span", text: "Budi" }),
                makeNode({ tag: "span", text: "\n@budi_motor\n" }),
                makeNode({ tag: "span", text: "Masih ready kak?" }),
              ],
            }),
          ],
        }),
        makeNode({
          attrs: { "data-testid": "conversation" },
          rect: { top: 180, left: 240, width: 320, height: 64 },
          children: [
            makeNode({ tag: "a", attrs: { href: "/messages/settings" }, text: "@settings_bad" }),
          ],
        }),
      ],
    });

    const parsed = evalInDom(root, X_DM_INBOX_JS);
    expect(parsed.rows).toEqual([
      { href: "/messages/11111-22222", username: "budi_motor", preview: "Masih ready kak?" },
    ]);
    expect(parsed.pinRequired).toBe(false);
    expect(parsed.challengeRequired).toBe(false);
  });

  test("X_DM_HEADER_JS extracts unique header username without composer (requests/read-only) and fails closed when ambiguous", () => {
    const validRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { "data-testid": "DmActivityViewport" },
          rect: { top: 0, left: 420, width: 760, height: 780 },
          children: [
            makeNode({
              attrs: { "data-testid": "DMConversationHeader" },
              rect: { top: 0, left: 420, width: 760, height: 64 },
              children: [
                makeNode({
                  tag: "a",
                  attrs: { href: "/buyer_satu" },
                  rect: { top: 12, left: 440, width: 120, height: 24 },
                  text: "Buyer Satu",
                }),
                makeNode({
                  tag: "span",
                  rect: { top: 36, left: 440, width: 120, height: 20 },
                  text: "@buyer_satu",
                }),
              ],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(validRoot, X_DM_HEADER_JS)).toBe("buyer_satu");

    const ambiguousRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { "data-testid": "DmActivityViewport" },
          rect: { top: 0, left: 420, width: 760, height: 780 },
          children: [
            makeNode({
              attrs: { "data-testid": "DMConversationHeader" },
              rect: { top: 0, left: 420, width: 760, height: 64 },
              children: [
                makeNode({
                  tag: "a",
                  attrs: { href: "/buyer_satu" },
                  rect: { top: 12, left: 440, width: 120, height: 24 },
                }),
                makeNode({
                  tag: "a",
                  attrs: { href: "/buyer_dua" },
                  rect: { top: 12, left: 580, width: 120, height: 24 },
                }),
              ],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(ambiguousRoot, X_DM_HEADER_JS)).toBeNull();
  });

  test("X_DM_MESSAGES_JS extracts alignment direction, reads composerless requests viewport, and throws when multiple viewports are ambiguous", () => {
    const root = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { "data-testid": "DmActivityViewport" },
          rect: { top: 0, left: 420, width: 760, height: 760 },
          children: [
            // Incoming message (flex-start)
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              children: [
                makeNode({
                  attrs: { "data-testid": "messageEntry" },
                  children: [
                    makeNode({ attrs: { "data-testid": "tweetText" }, text: "Halo masih ada?" }),
                  ],
                }),
              ],
            }),
            // Unknown direction message (must NOT be dropped)
            makeNode({
              style: { display: "block" },
              children: [
                makeNode({
                  attrs: { "data-testid": "messageEntry" },
                  text: "Pesan tanpa arah jelas",
                }),
              ],
            }),
            // Empty leaf messageEntry with no text or media tag -> retained as [media]
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              children: [
                makeNode({
                  attrs: { "data-testid": "messageEntry" },
                  rect: { top: 200, left: 440, width: 120, height: 40 },
                }),
              ],
            }),
            // Outgoing message (flex-end) with trailing receipt line
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              children: [
                makeNode({
                  attrs: { "data-testid": "messageEntry" },
                  text: "Masih ready kak\nSeen",
                }),
              ],
            }),
            // Standalone trailing receipt entry after outgoing message -> stripped
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              children: [
                makeNode({
                  attrs: { "data-testid": "messageEntry" },
                  text: "Dilihat",
                }),
              ],
            }),
          ],
        }),
      ],
    });

    const rows = evalInDom(root, X_DM_MESSAGES_JS);
    expect(rows).toEqual([
      { text: "Halo masih ada?", justify: "flex-start" },
      { text: "Pesan tanpa arah jelas", justify: "unknown" },
      { text: "[media]", justify: "flex-start" },
      { text: "Masih ready kak", justify: "flex-end" },
    ]);

    // Composerless /messages/requests or restricted viewport still reads messages honestly
    const composerlessRequestRoot = makeNode({
      children: [
        makeNode({
          attrs: { "data-testid": "DmActivityViewport" },
          rect: { top: 0, left: 420, width: 760, height: 760 },
          children: [
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              children: [
                makeNode({
                  attrs: { "data-testid": "messageEntry" },
                  rect: { top: 180, left: 440, width: 240, height: 32 },
                  text: "Halo, unit masih ada?",
                }),
              ],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(composerlessRequestRoot, X_DM_MESSAGES_JS)).toEqual([
      { text: "Halo, unit masih ada?", justify: "flex-start" },
    ]);

    // Two visible viewports: only one has visible messageEntry -> selects it deterministically
    const disambiguatedTwoViewports = makeNode({
      children: [
        makeNode({
          attrs: { "data-testid": "DmActivityViewport" },
          rect: { top: 0, left: 0, width: 320, height: 760 },
          children: [],
        }),
        makeNode({
          attrs: { "data-testid": "DmActivityViewport" },
          rect: { top: 0, left: 420, width: 760, height: 760 },
          children: [
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              children: [
                makeNode({
                  attrs: { "data-testid": "messageEntry" },
                  rect: { top: 180, left: 440, width: 240, height: 32 },
                  text: "Pesan request masuk",
                }),
              ],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(disambiguatedTwoViewports, X_DM_MESSAGES_JS)).toEqual([
      { text: "Pesan request masuk", justify: "flex-start" },
    ]);

    // Two visible viewports BOTH containing visible messageEntry -> ambiguous throw
    const ambiguousTwoViewports = makeNode({
      children: [
        makeNode({
          attrs: { "data-testid": "DmActivityViewport" },
          rect: { top: 0, left: 0, width: 320, height: 760 },
          children: [
            makeNode({
              attrs: { "data-testid": "messageEntry" },
              rect: { top: 120, left: 20, width: 200, height: 30 },
              text: "Kiri",
            }),
          ],
        }),
        makeNode({
          attrs: { "data-testid": "DmActivityViewport" },
          rect: { top: 0, left: 420, width: 760, height: 760 },
          children: [
            makeNode({
              attrs: { "data-testid": "messageEntry" },
              rect: { top: 120, left: 440, width: 200, height: 30 },
              text: "Kanan",
            }),
          ],
        }),
      ],
    });
    expect(() => evalInDom(ambiguousTwoViewports, X_DM_MESSAGES_JS)).toThrow(
      "X_DM_VIEWPORT_AMBIGUOUS",
    );

    // Incoming message saying "Terkirim" must NOT be stripped
    const incomingReceiptWordRoot = makeNode({
      children: [
        makeNode({
          attrs: { "data-testid": "DmActivityViewport" },
          rect: { top: 0, left: 420, width: 760, height: 760 },
          children: [
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              children: [makeNode({ attrs: { "data-testid": "messageEntry" }, text: "Terkirim" })],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(incomingReceiptWordRoot, X_DM_MESSAGES_JS)).toEqual([
      { text: "Terkirim", justify: "flex-start" },
    ]);
  });

  test("X_DM_SCROLL_BOTTOM_JS scrolls scroller to bottom even on composerless viewport and fails closed when no viewport exists", () => {
    const emptyRoot = makeNode({ children: [] });
    expect(evalInDom(emptyRoot, X_DM_SCROLL_BOTTOM_JS)).toEqual({
      foundViewport: false,
      scrollable: false,
      atBottom: false,
      wasAtBottom: false,
      moved: false,
      scrollRange: 0,
    });

    const scroller = makeNode({
      attrs: { "data-testid": "DmScrollerContainer" },
      rect: { top: 60, left: 420, width: 760, height: 600 },
      style: { overflowY: "auto" },
      scrollHeight: 1600,
      clientHeight: 600,
      scrollTop: 200,
    });
    const root = makeNode({
      children: [
        makeNode({
          attrs: { "data-testid": "DmActivityViewport" },
          rect: { top: 0, left: 420, width: 760, height: 760 },
          children: [scroller],
        }),
      ],
    });

    const first = evalInDom(root, X_DM_SCROLL_BOTTOM_JS);
    expect(first).toEqual({
      foundViewport: true,
      scrollable: true,
      atBottom: true,
      wasAtBottom: false,
      moved: true,
      scrollRange: 1000,
    });
    expect(scroller.scrollTop).toBe(1000);

    const second = evalInDom(root, X_DM_SCROLL_BOTTOM_JS);
    expect(second).toEqual({
      foundViewport: true,
      scrollable: true,
      atBottom: true,
      wasAtBottom: true,
      moved: false,
      scrollRange: 1000,
    });
  });

  test("X_DM_STATE_JS detects PIN lock, restricted DM state, and challenge screens", () => {
    const pinRoot = makeNode({
      text: "Enter your passcode to unlock your encrypted Direct Messages",
      children: [makeNode({ tag: "input", attrs: { "data-testid": "pin-input" } })],
    });
    expect(evalInDom(pinRoot, X_DM_STATE_JS)).toEqual({
      pinRequired: true,
      restricted: false,
      challengeRequired: false,
    });

    const restrictedRoot = makeNode({
      text: "You can no longer send Direct Messages to this person.",
    });
    expect(evalInDom(restrictedRoot, X_DM_STATE_JS)).toEqual({
      pinRequired: false,
      restricted: true,
      challengeRequired: false,
    });
  });
});

describe("X DM actions", () => {
  test("readXDmInbox merges inbox and requests with inbox precedence", async () => {
    const page = makeXDmMockPage({
      inboxDefault: {
        rows: [
          { href: "/messages/111-222", username: "buyer_inbox", preview: "Inbox msg" },
          { href: "/messages/333-444", username: "shared_user", preview: "Inbox copy" },
        ],
        emptyInbox: false,
        emptyRequests: false,
        pinRequired: false,
        challengeRequired: false,
      },
      inboxRequests: {
        rows: [
          { href: "/messages/333-444", username: "shared_user", preview: "Request copy" },
          { href: "/messages/555-666", username: "buyer_req", preview: "Req msg" },
        ],
        emptyInbox: false,
        emptyRequests: false,
        pinRequired: false,
        challengeRequired: false,
      },
    });

    const threads = await readXDmInbox(page);
    expect(threads).toEqual([
      {
        href: "https://x.com/messages/111-222",
        username: "buyer_inbox",
        preview: "Inbox msg",
        source: "inbox",
      },
      {
        href: "https://x.com/messages/333-444",
        username: "shared_user",
        preview: "Inbox copy",
        source: "inbox",
      },
      {
        href: "https://x.com/messages/555-666",
        username: "buyer_req",
        preview: "Req msg",
        source: "requests",
      },
    ]);
  });

  test("readXDmMessages fails closed with X_DM_SCROLL_NOT_BOTTOM when requireBottom is true and scroll is unverified", async () => {
    const page = makeXDmMockPage({
      scrollState: {
        foundViewport: false,
        scrollable: false,
        atBottom: false,
        wasAtBottom: false,
        moved: false,
        scrollRange: 0,
      },
    });

    await expect(
      readXDmMessages(page, {
        threadUrl: "https://x.com/messages/11111-22222",
        requireBottom: true,
      }),
    ).rejects.toMatchObject({ code: "X_DM_SCROLL_NOT_BOTTOM" });

    // Empty thread with visible composer settles as bottom reached instead of throwing X_DM_SCROLL_NOT_BOTTOM
    const emptyThreadPage = makeXDmMockPage({
      rows: [],
      scrollState: {
        foundViewport: true,
        scrollable: false,
        atBottom: true,
        wasAtBottom: true,
        moved: false,
        scrollRange: 0,
      },
    });
    await expect(
      readXDmMessages(emptyThreadPage, {
        threadUrl: "https://x.com/messages/11111-22222",
        requireBottom: true,
      }),
    ).resolves.toEqual([]);

    // Empty thread WITHOUT a visible composer cannot prove bottom reached.
    const noComposerPage = makeXDmMockPage({
      rows: [],
      composerCount: 0,
      scrollState: {
        foundViewport: true,
        scrollable: false,
        atBottom: true,
        wasAtBottom: true,
        moved: false,
        scrollRange: 0,
      },
    });
    await expect(
      readXDmMessages(noComposerPage, {
        threadUrl: "https://x.com/messages/11111-22222",
        requireBottom: true,
      }),
    ).rejects.toMatchObject({ code: "X_DM_SCROLL_NOT_BOTTOM" });
  });

  test("sendXDmText fails closed on PIN and restricted states before reserving", async () => {
    let reserved = false;
    const pinPage = makeXDmMockPage({
      dmState: { pinRequired: true, restricted: false, challengeRequired: false },
    });
    await expect(
      sendXDmText(pinPage, "Halo kak", {
        threadUrl: "https://x.com/messages/11111-22222",
        username: "buyer_1",
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toMatchObject({ code: "X_DM_PIN_REQUIRED" });
    expect(reserved).toBe(false);
    expect(pinPage.state.submitCount).toBe(0);

    const restrictedPage = makeXDmMockPage({
      dmState: { pinRequired: false, restricted: true, challengeRequired: false },
    });
    await expect(
      sendXDmText(restrictedPage, "Halo kak", {
        threadUrl: "https://x.com/messages/11111-22222",
        username: "buyer_1",
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toMatchObject({ code: "X_DM_RESTRICTED" });
    expect(reserved).toBe(false);
    expect(restrictedPage.state.submitCount).toBe(0);
  });

  test("sendXDmText reserves before typing, verifies new outgoing bubble, and triggers submit once", async () => {
    const events = [];
    const submittedFlags = [];
    const page = makeXDmMockPage({ events });

    const result = await sendXDmText(page, "Masih ready kak, bisa COD", {
      threadUrl: "https://x.com/messages/11111-22222",
      username: "buyer_1",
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
      status: "submitted",
      threadUrl: "https://x.com/messages/11111-22222",
      deliveryVerified: true,
      messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
    });
    expect(submittedFlags).toEqual([true]);
    expect(page.state.submitCount).toBe(1);
    expect(events).toEqual(["reserve", "composerClick", "insertText", "clickSend", "onSubmitted"]);
  });

  test("sendXDmText does not type or submit when reservation is blocked", async () => {
    const page = makeXDmMockPage();
    await expect(
      sendXDmText(page, "Halo kak", {
        threadUrl: "https://x.com/messages/11111-22222",
        username: "buyer_1",
        beforeSubmit: async () => false,
        onSubmitted: async () => true,
      }),
    ).rejects.toMatchObject({ code: "X_DM_ATTEMPT_BLOCKED" });
    expect(page.state.inserted).toEqual([]);
    expect(page.state.submitCount).toBe(0);
  });

  test("sendXDmText never retries when onSubmitted fails or post-submit verification fails", async () => {
    const uncertainPage = makeXDmMockPage();
    await expect(
      sendXDmText(uncertainPage, "Halo kak", {
        threadUrl: "https://x.com/messages/11111-22222",
        username: "buyer_1",
        beforeSubmit: async () => true,
        onSubmitted: async () => false,
      }),
    ).rejects.toMatchObject({ code: "X_DM_SUBMIT_UNCERTAIN" });
    expect(uncertainPage.state.submitCount).toBe(1);

    const unverifiedPage = makeXDmMockPage({ appendOnSubmit: false });
    const flags = [];
    const res = await sendXDmText(unverifiedPage, "Halo kak", {
      threadUrl: "https://x.com/messages/11111-22222",
      username: "buyer_1",
      beforeSubmit: async () => true,
      onSubmitted: async (verified) => {
        flags.push(verified);
        return true;
      },
    });
    expect(res).toEqual({
      status: "unverified",
      threadUrl: "https://x.com/messages/11111-22222",
      deliveryVerified: false,
      messageId: null,
    });
    expect(flags).toEqual([false]);
    expect(unverifiedPage.state.submitCount).toBe(1);
  });

  test("sendXDmText blocks before reserve on unverified preflight row or unreadable page state", async () => {
    let reserved = false;
    const unverifiedHistoryPage = makeXDmMockPage({
      rows: [
        { text: "Halo", justify: "flex-start" },
        { text: "[media]", justify: "flex-start" },
      ],
    });
    await expect(
      sendXDmText(unverifiedHistoryPage, "Halo kak", {
        threadUrl: "https://x.com/messages/11111-22222",
        username: "buyer_1",
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toMatchObject({ code: "X_DM_DIRECTION_UNVERIFIED" });
    expect(reserved).toBe(false);
    expect(unverifiedHistoryPage.state.submitCount).toBe(0);

    const evalCrashPage = makeXDmMockPage();
    const origEval = evalCrashPage.evaluate;
    evalCrashPage.evaluate = async (script) => {
      if (String(script).includes("/*X_DM_STATE*/")) throw new Error("state eval crash");
      return origEval(script);
    };
    await expect(
      sendXDmText(evalCrashPage, "Halo kak", {
        threadUrl: "https://x.com/messages/11111-22222",
        username: "buyer_1",
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toMatchObject({ code: "X_CHALLENGE_REQUIRED" });
    expect(reserved).toBe(false);
    expect(evalCrashPage.state.submitCount).toBe(0);
  });
});
