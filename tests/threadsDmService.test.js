const {
  THREADS_DM_INBOX_JS,
  assertThreadsDmRecipient,
  classifyThreadsDmMessage,
  isValidThreadsDmUsername,
  normalizeThreadsDmThreadUrl,
  normalizeThreadsUsername,
  readThreadsDmInbox,
  readThreadsDmMessages,
  scrollDmToBottom,
  sendThreadsDmText,
} = require("../src/services/threadsDm");
const { evalInDom, makeDomPage, makeNode, makePage } = require("./helpers/threadsDmTestHarness");

describe("Threads DM service guards", () => {
  test("normalizes usernames and thread URLs strictly", () => {
    expect(normalizeThreadsUsername(" @Buyer_1 ")).toBe("buyer_1");
    expect(isValidThreadsDmUsername("buyer_1")).toBe(true);
    expect(isValidThreadsDmUsername("buyer 1")).toBe(false);
    expect(normalizeThreadsDmThreadUrl("https://www.threads.com/messages/t/42/")).toBe(
      "https://www.threads.com/messages/t/42",
    );
    expect(normalizeThreadsDmThreadUrl("/messages/t/42")).toBe(
      "https://www.threads.com/messages/t/42",
    );
    expect(normalizeThreadsDmThreadUrl("https://www.threads.com/messages/new")).toBeNull();
    expect(normalizeThreadsDmThreadUrl("https://threads.com.evil.com/messages/t/42")).toBeNull();
  });

  test("classifies direction only from bubble alignment evidence", () => {
    expect(classifyThreadsDmMessage({ justify: "flex-end" })).toEqual({
      isOutgoing: true,
      directionVerified: true,
    });
    expect(classifyThreadsDmMessage({ justify: "flex-start" })).toEqual({
      isOutgoing: false,
      directionVerified: true,
    });
    expect(classifyThreadsDmMessage({ justify: "unknown" })).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    expect(classifyThreadsDmMessage({ justify: "normal" })).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    expect(classifyThreadsDmMessage({})).toEqual({
      isOutgoing: null,
      directionVerified: false,
    });
    expect(
      classifyThreadsDmMessage({
        justify: "unknown",
        text: "kaltimberandai accepted your message request.",
      }),
    ).toEqual({
      isOutgoing: null,
      directionVerified: false,
      sys: true,
    });
  });

  test("reserves before typing and verifies the outgoing bubble after Enter", async () => {
    const page = makePage();
    const events = [];
    const submittedFlags = [];
    const result = await sendThreadsDmText(page, "Halo kak, masih ada", {
      threadUrl: "https://www.threads.com/messages/t/42",
      username: "buyer123",
      beforeSubmit: async () => {
        events.push("reserve");
        return true;
      },
      onSubmitted: async (deliveryVerified) => {
        events.push("submitted");
        submittedFlags.push(deliveryVerified);
        return true;
      },
    });
    expect(result).toEqual({
      status: "submitted",
      threadUrl: "https://www.threads.com/messages/t/42",
      deliveryVerified: true,
      messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
    });
    expect(events).toEqual(["reserve", "submitted"]);
    expect(submittedFlags).toEqual([true]);
    expect(page.state.presses).toBe(1);
  });

  test("does not type or press Enter when reservation is blocked", async () => {
    const page = makePage();
    await expect(
      sendThreadsDmText(page, "Halo", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        beforeSubmit: async () => false,
        onSubmitted: async () => true,
      }),
    ).rejects.toThrow("THREADS_DM_ATTEMPT_BLOCKED");
    expect(page.state.presses).toBe(0);
    expect(page.state.rows).toHaveLength(1);
  });

  test("stops before reserving when the recipient cannot be verified", async () => {
    const page = makePage({ recipientOk: false });
    let reserved = false;
    await expect(
      sendThreadsDmText(page, "Halo", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toThrow("THREADS_DM_RECIPIENT_MISMATCH");
    expect(reserved).toBe(false);
    expect(page.state.presses).toBe(0);
  });

  test("never disables recipient verification when expected username is missing", async () => {
    const page = makePage({ recipientOk: true });
    let reserved = false;
    await expect(
      sendThreadsDmText(page, "Halo", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "",
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toThrow("THREADS_DM_USERNAME_INVALID");
    expect(reserved).toBe(false);
    expect(page.state.presses).toBe(0);
  });

  test("marks uncertain when the submission callback fails", async () => {
    const page = makePage();
    await expect(
      sendThreadsDmText(page, "Halo", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        beforeSubmit: async () => true,
        onSubmitted: async () => false,
      }),
    ).rejects.toMatchObject({ code: "THREADS_DM_SUBMIT_UNCERTAIN" });
    expect(page.state.presses).toBe(1);
  });

  test("returns deliveryVerified=false when only an old identical outgoing bubble exists", async () => {
    const page = makePage({
      rows: [
        { text: "Apa masih ada?", justify: "flex-start" },
        { text: "Masih kak", justify: "flex-end" },
      ],
      appendOnEnter: false,
    });
    const submittedFlags = [];
    const result = await sendThreadsDmText(page, "Masih kak", {
      threadUrl: "https://www.threads.com/messages/t/42",
      username: "buyer123",
      beforeSubmit: async () => true,
      onSubmitted: async (deliveryVerified) => {
        submittedFlags.push(deliveryVerified);
        return true;
      },
    });
    expect(result).toEqual({
      status: "unverified",
      threadUrl: "https://www.threads.com/messages/t/42",
      deliveryVerified: false,
      messageId: null,
    });
    expect(submittedFlags).toEqual([false]);
  });

  test("verifies delivery when a second new identical outgoing bubble appears", async () => {
    const page = makePage({
      rows: [{ text: "Masih kak", justify: "flex-end" }],
      appendOnEnter: true,
    });
    const submittedFlags = [];
    const result = await sendThreadsDmText(page, "Masih kak", {
      threadUrl: "https://www.threads.com/messages/t/42",
      username: "buyer123",
      beforeSubmit: async () => true,
      onSubmitted: async (deliveryVerified) => {
        submittedFlags.push(deliveryVerified);
        return true;
      },
    });
    expect(result.deliveryVerified).toBe(true);
    expect(result.status).toBe("submitted");
    expect(result.messageId).toMatch(/^[a-f0-9]{32}$/);
    expect(submittedFlags).toEqual([true]);
  });

  test("returns deliveryVerified=false when final URL differs from expected threadUrl", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/42",
      urlAfterEnter: "https://www.threads.com/messages/t/99",
      appendOnEnter: true,
    });
    const submittedFlags = [];
    const result = await sendThreadsDmText(page, "Halo kak", {
      threadUrl: "https://www.threads.com/messages/t/42",
      username: "buyer123",
      beforeSubmit: async () => true,
      onSubmitted: async (deliveryVerified) => {
        submittedFlags.push(deliveryVerified);
        return true;
      },
    });
    expect(result).toEqual({
      status: "unverified",
      threadUrl: "https://www.threads.com/messages/t/99",
      deliveryVerified: false,
      messageId: null,
    });
    expect(submittedFlags).toEqual([false]);
  });

  test("verifies new-chat mode only when URL resolves to /messages/t/<id> and recipient re-verifies", async () => {
    const stuckPage = makePage({
      url: "https://www.threads.com/messages/new",
      rows: [],
      appendOnEnter: true,
      urlAfterEnter: "https://www.threads.com/messages/new",
    });
    const stuckFlags = [];
    const stuck = await sendThreadsDmText(stuckPage, "Halo pertama", {
      username: "buyer123",
      beforeSubmit: async () => true,
      onSubmitted: async (flag) => {
        stuckFlags.push(flag);
        return true;
      },
    });
    expect(stuck).toEqual({
      status: "unverified",
      threadUrl: "https://www.threads.com/messages/new/@buyer123",
      deliveryVerified: false,
      messageId: null,
    });
    expect(stuckFlags).toEqual([false]);

    const resolvedPage = makePage({
      url: "https://www.threads.com/messages/new",
      rows: [],
      appendOnEnter: true,
      urlAfterEnter: "https://www.threads.com/messages/t/77",
      recipientAfterEnter: true,
    });
    const resolvedFlags = [];
    const resolved = await sendThreadsDmText(resolvedPage, "Halo pertama", {
      username: "buyer123",
      beforeSubmit: async () => true,
      onSubmitted: async (flag) => {
        resolvedFlags.push(flag);
        return true;
      },
    });
    expect(resolved).toEqual({
      status: "submitted",
      threadUrl: "https://www.threads.com/messages/t/77",
      deliveryVerified: true,
      messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
    });
    expect(resolvedFlags).toEqual([true]);

    const wrongRecipientPage = makePage({
      url: "https://www.threads.com/messages/new",
      rows: [],
      appendOnEnter: true,
      urlAfterEnter: "https://www.threads.com/messages/t/77",
      recipientAfterEnter: false,
    });
    const wrongRecipient = await sendThreadsDmText(wrongRecipientPage, "Halo pertama", {
      username: "buyer123",
      beforeSubmit: async () => true,
      onSubmitted: async () => true,
    });
    expect(wrongRecipient.deliveryVerified).toBe(false);
    expect(wrongRecipient.messageId).toBeNull();
  });

  test("reads inbox rows, enforces per-tab empty markers, tags sources, and dedupes with inbox precedence", async () => {
    const page = makePage({
      inbox: {
        rows: [{ href: "/messages/t/42/", username: "buyer123", preview: "Apa masih ada?" }],
        emptyInbox: false,
        emptyRequests: false,
      },
      inboxRequests: {
        rows: [
          {
            href: "https://www.threads.com/messages/t/42",
            username: "buyer123_req",
            preview: "duplicate",
          },
          { href: "/messages/t/99/", username: "requser", preview: "halo" },
        ],
        emptyInbox: false,
        emptyRequests: false,
      },
    });
    await expect(readThreadsDmInbox(page)).resolves.toEqual([
      {
        href: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        preview: "Apa masih ada?",
        source: "inbox",
      },
      {
        href: "https://www.threads.com/messages/t/99",
        username: "requser",
        preview: "halo",
        source: "requests",
      },
    ]);

    const emptyPage = makePage({
      inbox: { rows: [], emptyInbox: true, emptyRequests: false },
      inboxRequests: { rows: [], emptyInbox: false, emptyRequests: true },
    });
    await expect(readThreadsDmInbox(emptyPage)).resolves.toEqual([]);

    // Inbox empty + requests rows works
    const reqOnlyPage = makePage({
      inbox: { rows: [], emptyInbox: true, emptyRequests: false },
      inboxRequests: {
        rows: [{ href: "/messages/t/99/", username: "requser", preview: "halo" }],
        emptyInbox: false,
        emptyRequests: false,
      },
    });
    await expect(readThreadsDmInbox(reqOnlyPage)).resolves.toEqual([
      {
        href: "https://www.threads.com/messages/t/99",
        username: "requser",
        preview: "halo",
        source: "requests",
      },
    ]);

    // Requests unresolved throws even when inbox has rows
    const unresolvedReqPage = makePage({
      inbox: {
        rows: [{ href: "/messages/t/42/", username: "buyer123", preview: "Apa masih ada?" }],
        emptyInbox: false,
        emptyRequests: false,
      },
      inboxRequests: { rows: [], emptyInbox: false, emptyRequests: false },
    });
    await expect(readThreadsDmInbox(unresolvedReqPage)).rejects.toThrow(
      "THREADS_DM_INBOX_UNRESOLVED",
    );

    // Wrong empty marker on requests tab ('No messages yet' instead of 'No message requests yet') fails closed
    const wrongReqMarkerPage = makePage({
      inbox: {
        rows: [{ href: "/messages/t/42/", username: "buyer123", preview: "Apa masih ada?" }],
        emptyInbox: false,
        emptyRequests: false,
      },
      inboxRequests: { rows: [], emptyInbox: true, emptyRequests: false },
    });
    await expect(readThreadsDmInbox(wrongReqMarkerPage)).rejects.toThrow(
      "THREADS_DM_INBOX_UNRESOLVED",
    );

    // Wrong empty marker on inbox tab ('No message requests yet') fails closed even when requests has rows
    const wrongInboxMarkerPage = makePage({
      inbox: { rows: [], emptyInbox: false, emptyRequests: true },
      inboxRequests: {
        rows: [{ href: "/messages/t/99/", username: "requser", preview: "halo" }],
        emptyInbox: false,
        emptyRequests: false,
      },
    });
    await expect(readThreadsDmInbox(wrongInboxMarkerPage)).rejects.toThrow(
      "THREADS_DM_INBOX_UNRESOLVED",
    );

    // THREADS_DM_INBOX_JS exposes separate per-tab empty booleans from real DOM text
    const inboxOnlyDom = makeNode({ text: "No messages yet" });
    expect(evalInDom(inboxOnlyDom, THREADS_DM_INBOX_JS)).toEqual({
      rows: [],
      emptyInbox: true,
      emptyRequests: false,
    });
    const reqOnlyDom = makeNode({ text: "No message requests yet" });
    expect(evalInDom(reqOnlyDom, THREADS_DM_INBOX_JS)).toEqual({
      rows: [],
      emptyInbox: false,
      emptyRequests: true,
    });
  });

  test("clicks Accept only AFTER beforeSubmit resolves true, snapshots after Accept, and never clicks when beforeSubmit fails", async () => {
    const events = [];
    const page = makePage({
      acceptRequest: true,
      composerAvailable: false,
      rows: [{ text: "Permintaan pesan", justify: "flex-start" }],
      rowsAfterAccept: [
        { text: "Permintaan pesan", justify: "flex-start" },
        { text: "Halo kak, masih ada", justify: "flex-end" },
      ],
      events,
    });
    const result = await sendThreadsDmText(page, "Halo kak, masih ada", {
      threadUrl: "https://www.threads.com/messages/t/42",
      username: "buyer123",
      beforeSubmit: async () => {
        events.push("reserve");
        expect(page.state.accepted).toBe(false);
        return true;
      },
      onSubmitted: async (deliveryVerified) => {
        events.push(`submitted:${deliveryVerified}`);
        return true;
      },
    });
    expect(page.state.accepted).toBe(true);
    expect(page.state.acceptClicks).toBe(1);
    expect(result.deliveryVerified).toBe(true);
    expect(page.state.presses).toBe(1);
    expect(events.slice(0, 5)).toEqual(["reserve", "accept", "messages", "type", "enter"]);
    expect(events[events.length - 1]).toBe("submitted:true");

    // When beforeSubmit returns false, Accept MUST NOT be clicked
    const blockedEvents = [];
    const blockedPage = makePage({
      acceptRequest: true,
      composerAvailable: false,
      events: blockedEvents,
    });
    await expect(
      sendThreadsDmText(blockedPage, "Halo kak", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        beforeSubmit: async () => {
          blockedEvents.push("reserve:false");
          return false;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toThrow("THREADS_DM_ATTEMPT_BLOCKED");
    expect(blockedPage.state.accepted).toBe(false);
    expect(blockedPage.state.acceptClicks).toBe(0);
    expect(blockedPage.state.presses).toBe(0);
    expect(blockedEvents).toEqual(["reserve:false"]);
  });

  test("allowAccept:false never clicks Accept even when a scoped Accept button exists", async () => {
    const page = makePage({ acceptRequest: true, composerAvailable: false });
    let reserved = false;
    await expect(
      sendThreadsDmText(page, "Follow-up", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        allowAccept: false,
        beforeSubmit: async () => {
          reserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toThrow("THREADS_DM_COMPOSER_AMBIGUOUS");
    expect(reserved).toBe(false);
    expect(page.state.accepted).toBe(false);
    expect(page.state.acceptClicks).toBe(0);
    expect(page.state.presses).toBe(0);
  });

  test("fails closed when recipient or URL drifts after clicking Accept", async () => {
    const driftedPage = makePage({
      acceptRequest: true,
      composerAvailable: false,
      recipientAfterAccept: false,
    });
    await expect(
      sendThreadsDmText(driftedPage, "Halo kak", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        beforeSubmit: async () => true,
        onSubmitted: async () => true,
      }),
    ).rejects.toMatchObject({ code: "THREADS_DM_SUBMIT_UNCERTAIN" });
    expect(driftedPage.state.accepted).toBe(true);
    expect(driftedPage.state.presses).toBe(0);
  });

  test("throws THREADS_DM_ACCEPT_FAILED (not SUBMIT_UNCERTAIN) when composer never appears after Accept", async () => {
    const events = [];
    const page = makePage({
      acceptRequest: true,
      composerAvailable: false,
      composerAfterAccept: false,
      events,
    });
    const onSubmitted = jest.fn().mockResolvedValue(true);
    let caught = null;
    try {
      await sendThreadsDmText(page, "Halo kak", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        beforeSubmit: async () => {
          events.push("reserve");
          return true;
        },
        onSubmitted,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(Error);
    expect(caught.code).toBe("THREADS_DM_ACCEPT_FAILED");
    expect(caught.message).toBe("THREADS_DM_ACCEPT_FAILED");
    expect(page.state.accepted).toBe(true);
    expect(page.state.acceptClicks).toBe(1);
    expect(page.state.typed).toBe("");
    expect(page.state.presses).toBe(0);
    expect(onSubmitted).not.toHaveBeenCalled();
    expect(events).toEqual(["reserve", "accept"]);
  });

  test("new-message recipient field requires exactly one matching chip", async () => {
    const makeComposer = () =>
      makeNode({
        attrs: { contenteditable: "true", role: "textbox" },
        rect: { top: 680, left: 450, width: 700, height: 40 },
      });

    const zeroChipRoot = makeNode({ children: [makeComposer()] });
    await expect(
      assertThreadsDmRecipient(
        makeDomPage(zeroChipRoot, "https://www.threads.com/messages/new"),
        "buyer123",
      ),
    ).resolves.toBe(false);

    const oneChipRoot = makeNode({
      children: [
        makeNode({
          tag: "button",
          attrs: { "aria-label": "Remove buyer123" },
          rect: { top: 64, left: 460, width: 90, height: 28 },
        }),
        makeComposer(),
      ],
    });
    await expect(
      assertThreadsDmRecipient(
        makeDomPage(oneChipRoot, "https://www.threads.com/messages/new"),
        "buyer123",
      ),
    ).resolves.toBe(true);

    const multiChipRoot = makeNode({
      children: [
        makeNode({
          tag: "button",
          attrs: { "aria-label": "Remove buyer123" },
          rect: { top: 64, left: 460, width: 90, height: 28 },
        }),
        makeNode({
          tag: "button",
          attrs: { "aria-label": "Remove otheruser" },
          rect: { top: 64, left: 560, width: 90, height: 28 },
        }),
        makeComposer(),
      ],
    });
    await expect(
      assertThreadsDmRecipient(
        makeDomPage(multiChipRoot, "https://www.threads.com/messages/new"),
        "buyer123",
      ),
    ).resolves.toBe(false);

    const dupChipRoot = makeNode({
      children: [
        makeNode({
          tag: "button",
          attrs: { "aria-label": "Remove buyer123" },
          rect: { top: 64, left: 460, width: 90, height: 28 },
        }),
        makeNode({
          tag: "button",
          attrs: { "aria-label": "Remove buyer123" },
          rect: { top: 64, left: 560, width: 90, height: 28 },
        }),
        makeComposer(),
      ],
    });
    await expect(
      assertThreadsDmRecipient(
        makeDomPage(dupChipRoot, "https://www.threads.com/messages/new"),
        "buyer123",
      ),
    ).resolves.toBe(false);
  });

  test("readThreadsDmMessages fails closed under requireBottom on not-at-bottom, post-mount TOCTOU, moving confirm scroll, or scroll errors", async () => {
    const stuckPage = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      evaluate: async (script) => {
        const source = String(script);
        if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
          return { scrollable: true, atBottom: false };
        }
        return [{ text: "Pesan lama", justify: "flex-end" }];
      },
    };

    await expect(
      readThreadsDmMessages(stuckPage, { username: "buyer123", requireBottom: true }),
    ).rejects.toMatchObject({ code: "THREADS_DM_SCROLL_NOT_BOTTOM" });

    // Pre-mount returns scrollable:false, then once rows appear pane becomes scrollable & stuck
    let scrollCalls = 0;
    const toctouPage = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      evaluate: async (script) => {
        const source = String(script);
        if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
          scrollCalls += 1;
          return scrollCalls === 1
            ? { scrollable: false, atBottom: true }
            : { scrollable: true, atBottom: false };
        }
        return [{ text: "Pesan tengah", justify: "flex-end" }];
      },
    };
    await expect(
      readThreadsDmMessages(toctouPage, { username: "buyer123", requireBottom: true }),
    ).rejects.toMatchObject({ code: "THREADS_DM_SCROLL_NOT_BOTTOM" });

    // Scroll evaluate throwing fails closed under requireBottom: true
    const errorScrollPage = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      evaluate: async (script) => {
        const source = String(script);
        if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
          throw new Error("Execution context destroyed");
        }
        return [{ text: "Pesan lama", justify: "flex-end" }];
      },
    };
    await expect(
      readThreadsDmMessages(errorScrollPage, { username: "buyer123", requireBottom: true }),
    ).rejects.toMatchObject({ code: "THREADS_DM_SCROLL_NOT_BOTTOM" });

    // Confirm scroll jumping (moved: true, wasAtBottom: false) never settles as bottom
    const movingPage = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      evaluate: async (script) => {
        const source = String(script);
        if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
          return { scrollable: true, atBottom: true, wasAtBottom: false, moved: true };
        }
        return [{ text: "Pesan lama", justify: "flex-end" }];
      },
    };
    await expect(
      readThreadsDmMessages(movingPage, { username: "buyer123", requireBottom: true }),
    ).rejects.toMatchObject({ code: "THREADS_DM_SCROLL_NOT_BOTTOM" });

    // Non-object evaluate result / missing grid fails closed under requireBottom: true
    for (const badScrollResult of [
      null,
      { foundGrid: false, scrollable: false, atBottom: false, wasAtBottom: false, moved: false },
    ]) {
      const badScrollPage = {
        url: () => "https://www.threads.com/messages/t/42",
        waitForTimeout: async () => {},
        evaluate: async (script) => {
          const source = String(script);
          if (source.includes("THREADS_DM_SCROLL_BOTTOM")) return badScrollResult;
          return [{ text: "Pesan lama", justify: "flex-end" }];
        },
      };
      await expect(
        readThreadsDmMessages(badScrollPage, { username: "buyer123", requireBottom: true }),
      ).rejects.toMatchObject({ code: "THREADS_DM_SCROLL_NOT_BOTTOM" });
    }

    // Round-6 confirmScroll returning scrollable:false while tail changed fails closed (does not settle)
    let changingTailCalls = 0;
    let msgReadCalls = 0;
    const flippingGridPage = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      evaluate: async (script) => {
        const source = String(script);
        if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
          changingTailCalls += 1;
          return changingTailCalls % 3 === 0
            ? {
                foundGrid: true,
                scrollable: false,
                atBottom: true,
                wasAtBottom: true,
                moved: false,
                scrollRange: 0,
              }
            : {
                foundGrid: true,
                scrollable: true,
                atBottom: true,
                wasAtBottom: true,
                moved: false,
                scrollRange: 400,
              };
        }
        msgReadCalls += 1;
        return [{ text: `Pesan ke-${msgReadCalls}`, justify: "flex-start" }];
      },
    };
    await expect(
      readThreadsDmMessages(flippingGridPage, { username: "buyer123", requireBottom: true }),
    ).rejects.toMatchObject({ code: "THREADS_DM_SCROLL_NOT_BOTTOM" });

    // scrollRange growing between post-mount and confirm (e.g. column-reverse scrollHeight 1200->2000 at scrollTop 0)
    // retries until scrollRange stabilizes on both reads
    let rangeStep = 0;
    const growingRangePage = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      evaluate: async (script) => {
        const source = String(script);
        if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
          rangeStep += 1;
          const range = rangeStep <= 2 ? 720 : 1520;
          return {
            foundGrid: true,
            scrollable: true,
            atBottom: true,
            wasAtBottom: true,
            moved: false,
            scrollRange: range,
          };
        }
        return rangeStep <= 2
          ? [{ text: "Pesan awal", justify: "flex-end" }]
          : [{ text: "Pesan pembeli terbaru", justify: "flex-start" }];
      },
    };
    const settledAfterGrowth = await readThreadsDmMessages(growingRangePage, {
      username: "buyer123",
      requireBottom: true,
    });
    expect(settledAfterGrowth.at(-1).text).toBe("Pesan pembeli terbaru");
    expect(rangeStep).toBe(6);

    // If scrollRange never stabilizes (e.g. continuous lazy growth while scrollTop stays 0), fail closed
    let endlessStep = 0;
    const endlessGrowthPage = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      evaluate: async (script) => {
        const source = String(script);
        if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
          endlessStep += 1;
          return {
            foundGrid: true,
            scrollable: true,
            atBottom: true,
            wasAtBottom: true,
            moved: false,
            scrollRange: endlessStep * 400,
          };
        }
        return [{ text: "Pesan terus tumbuh", justify: "flex-start" }];
      },
    };
    await expect(
      readThreadsDmMessages(endlessGrowthPage, { username: "buyer123", requireBottom: true }),
    ).rejects.toMatchObject({ code: "THREADS_DM_SCROLL_NOT_BOTTOM" });

    const bestEffort = await readThreadsDmMessages(stuckPage, {
      username: "buyer123",
      requireBottom: false,
    });
    expect(bestEffort).toHaveLength(1);
    expect(bestEffort[0].text).toBe("Pesan lama");
  });

  test("sendThreadsDmText tolerates GRID_MISSING while a brand-new /messages/new thread hydrates and calls onSubmitted", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/new",
      rows: [],
      appendOnEnter: true,
      urlAfterEnter: "https://www.threads.com/messages/t/77",
      recipientAfterEnter: true,
    });
    const baseEval = page.evaluate;
    let postEnterReads = 0;
    page.evaluate = async (script, arg) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_MESSAGES")) {
        if (page.state.presses === 0) {
          throw new Error("THREADS_DM_GRID_MISSING");
        }
        postEnterReads += 1;
        if (postEnterReads <= 2) {
          throw new Error("THREADS_DM_GRID_MISSING");
        }
      }
      return baseEval(script, arg);
    };
    const submittedFlags = [];
    const result = await sendThreadsDmText(page, "Halo pertama", {
      username: "buyer123",
      beforeSubmit: async () => true,
      onSubmitted: async (verified) => {
        submittedFlags.push(verified);
        return true;
      },
    });
    expect(result).toEqual({
      status: "submitted",
      threadUrl: "https://www.threads.com/messages/t/77",
      deliveryVerified: true,
      messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
    });
    expect(submittedFlags).toEqual([true]);
    expect(postEnterReads).toBe(3);
  });

  test("sendThreadsDmText on existing thread marks unverified and still invokes onSubmitted when grid stays missing after hydration window", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/42",
      rows: [{ text: "Apa masih ada?", justify: "flex-start" }],
      appendOnEnter: true,
      recipientOk: true,
    });
    const baseEval = page.evaluate;
    let postEnterReads = 0;
    page.evaluate = async (script, arg) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_MESSAGES") && page.state.presses > 0) {
        postEnterReads += 1;
        throw new Error("THREADS_DM_GRID_MISSING");
      }
      return baseEval(script, arg);
    };
    const submittedFlags = [];
    const result = await sendThreadsDmText(page, "Masih ready kak", {
      threadUrl: "https://www.threads.com/messages/t/42",
      username: "buyer123",
      beforeSubmit: async () => true,
      onSubmitted: async (verified) => {
        submittedFlags.push(verified);
        return true;
      },
    });
    expect(result).toEqual({
      status: "unverified",
      threadUrl: "https://www.threads.com/messages/t/42",
      deliveryVerified: false,
      messageId: null,
    });
    expect(submittedFlags).toEqual([false]);
    expect(postEnterReads).toBe(2);
  });

  test("scrollDmToBottom rethrows THREADS_DM_GRID_AMBIGUOUS instead of swallowing to ok:false", async () => {
    const ambiguousPage = {
      evaluate: async () => {
        throw new Error("THREADS_DM_GRID_AMBIGUOUS");
      },
    };
    await expect(scrollDmToBottom(ambiguousPage)).rejects.toMatchObject({
      code: "THREADS_DM_GRID_AMBIGUOUS",
    });
  });

  test("polls briefly before returning empty when bubbles render slowly", async () => {
    let messageCalls = 0;
    const page = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      evaluate: async (script) => {
        const source = String(script);
        if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
          return { scrollable: false, atBottom: true };
        }
        messageCalls += 1;
        return messageCalls < 3 ? [] : [{ text: "Baru muncul", justify: "flex-start" }];
      },
    };
    const messages = await readThreadsDmMessages(page, { username: "buyer123" });
    expect(messageCalls).toBe(3);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      text: "Baru muncul",
      isOutgoing: false,
      directionVerified: true,
    });
  });
});
