const {
  THREADS_DM_CLICK_ACCEPT_JS,
  THREADS_DM_FIND_ACCEPT_JS,
  THREADS_DM_FIND_TO_SEARCH_INPUT_JS,
  THREADS_DM_INBOX_JS,
  THREADS_DM_MESSAGES_JS,
  THREADS_DM_SCROLL_BOTTOM_JS,
  assertThreadsDmRecipient,
  readThreadsDmHeaderUsername,
  readThreadsDmMessages,
  sendThreadsDmText,
} = require("../src/services/threadsDm");
const { evalInDom, makeDomPage, makeNode } = require("./helpers/threadsDmTestHarness");

describe("Threads DM DOM scripts", () => {
  test("scopes Accept strictly to the active conversation pane and ignores document-wide stray Accept buttons", async () => {
    let strayCookieClicks = 0;
    let strayModalClicks = 0;
    let straySidebarClicks = 0;
    let scopedClicks = 0;

    const makeStrayNodes = () => [
      // Cookie banner at bottom full-width
      makeNode({
        rect: { top: 720, left: 0, width: 1280, height: 80 },
        children: [
          makeNode({
            tag: "button",
            text: "Accept",
            rect: { top: 740, left: 900, width: 90, height: 34 },
            onClick: () => {
              strayCookieClicks += 1;
            },
          }),
        ],
      }),
      // Modal dialog overlapping the grid
      makeNode({
        attrs: { role: "dialog" },
        rect: { top: 200, left: 500, width: 320, height: 220 },
        children: [
          makeNode({
            tag: "button",
            text: "Accept",
            rect: { top: 360, left: 600, width: 90, height: 34 },
            onClick: () => {
              strayModalClicks += 1;
            },
          }),
        ],
      }),
      // Left sidebar button outside right pane
      makeNode({
        rect: { top: 200, left: 40, width: 260, height: 200 },
        children: [
          makeNode({
            tag: "button",
            text: "Accept",
            rect: { top: 260, left: 80, width: 90, height: 34 },
            onClick: () => {
              straySidebarClicks += 1;
            },
          }),
        ],
      }),
    ];

    const grid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 420, width: 760, height: 540 },
    });

    // Only document-wide stray Accept buttons present -> count === 0, click returns false
    const strayOnlyRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [...makeStrayNodes(), grid],
    });
    expect(evalInDom(strayOnlyRoot, THREADS_DM_FIND_ACCEPT_JS)).toBe(0);
    expect(evalInDom(strayOnlyRoot, THREADS_DM_CLICK_ACCEPT_JS)).toBe(false);
    expect(strayCookieClicks + strayModalClicks + straySidebarClicks).toBe(0);

    // Scoped Accept in right pane sharing container with Block/Delete works despite strays
    const scopedActionBar = makeNode({
      rect: { top: 640, left: 440, width: 700, height: 60 },
      children: [
        makeNode({
          tag: "div",
          attrs: { role: "button" },
          text: "Block",
          rect: { top: 650, left: 480, width: 90, height: 34 },
        }),
        makeNode({
          tag: "div",
          attrs: { role: "button" },
          text: "Delete",
          rect: { top: 650, left: 590, width: 90, height: 34 },
        }),
        makeNode({
          tag: "div",
          attrs: { role: "button" },
          text: "Accept",
          rect: { top: 650, left: 700, width: 90, height: 34 },
          onClick: () => {
            scopedClicks += 1;
          },
        }),
      ],
    });
    const scopedRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [...makeStrayNodes(), grid, scopedActionBar],
    });
    expect(evalInDom(scopedRoot, THREADS_DM_FIND_ACCEPT_JS)).toBe(1);
    expect(evalInDom(scopedRoot, THREADS_DM_CLICK_ACCEPT_JS)).toBe(true);
    expect(scopedClicks).toBe(1);
    expect(strayCookieClicks + strayModalClicks + straySidebarClicks).toBe(0);

    // Scoped Accept inside [role=grid] bounds also matches uniquely
    let inGridClicks = 0;
    const inGridRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        ...makeStrayNodes(),
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
          children: [
            makeNode({
              tag: "button",
              text: "Accept",
              rect: { top: 560, left: 700, width: 90, height: 34 },
              onClick: () => {
                inGridClicks += 1;
              },
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(inGridRoot, THREADS_DM_FIND_ACCEPT_JS)).toBe(1);
    expect(evalInDom(inGridRoot, THREADS_DM_CLICK_ACCEPT_JS)).toBe(true);
    expect(inGridClicks).toBe(1);

    // Two scoped Accept buttons -> ambiguous, never clicks
    let dupClicks = 0;
    const dupRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
          children: [
            makeNode({
              tag: "button",
              text: "Accept",
              rect: { top: 520, left: 600, width: 90, height: 34 },
              onClick: () => {
                dupClicks += 1;
              },
            }),
            makeNode({
              tag: "button",
              text: "Accept",
              rect: { top: 560, left: 700, width: 90, height: 34 },
              onClick: () => {
                dupClicks += 1;
              },
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(dupRoot, THREADS_DM_FIND_ACCEPT_JS)).toBe(2);
    expect(evalInDom(dupRoot, THREADS_DM_CLICK_ACCEPT_JS)).toBe(false);
    expect(dupClicks).toBe(0);

    // End-to-end sendThreadsDmText with DOM-backed Accept scoping:
    // (a) stray-only fails preflight without reserving or clicking any stray button
    let strayOnlyReserved = false;
    const strayOnlyPage = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      waitForFunction: async () => {},
      locator: () => ({ count: async () => 0 }),
      keyboard: { insertText: async () => {}, press: async () => {} },
      evaluate: async (script) => {
        const source = typeof script === "function" ? script.toString() : String(script);
        if (source.includes("THREADS_DM_RECIPIENT")) return true;
        return evalInDom(strayOnlyRoot, source);
      },
    };
    await expect(
      sendThreadsDmText(strayOnlyPage, "Halo kak", {
        threadUrl: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        beforeSubmit: async () => {
          strayOnlyReserved = true;
          return true;
        },
        onSubmitted: async () => true,
      }),
    ).rejects.toThrow("THREADS_DM_COMPOSER_AMBIGUOUS");
    expect(strayOnlyReserved).toBe(false);
    expect(strayCookieClicks + strayModalClicks + straySidebarClicks).toBe(0);

    // (b) scoped Accept + stray buttons: reserves first, clicks only scoped Accept, sends cleanly
    const domEvents = [];
    let domComposerReady = false;
    let domTyped = "";
    const domMessages = [{ text: "Permintaan pesan", justify: "flex-start" }];
    const e2eScopedRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        ...makeStrayNodes(),
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
        }),
        makeNode({
          rect: { top: 640, left: 440, width: 700, height: 60 },
          children: [
            makeNode({
              tag: "button",
              text: "Block",
              rect: { top: 650, left: 480, width: 90, height: 34 },
            }),
            makeNode({
              tag: "button",
              text: "Accept",
              rect: { top: 650, left: 700, width: 90, height: 34 },
              onClick: () => {
                domEvents.push("scoped-accept-click");
                domComposerReady = true;
              },
            }),
          ],
        }),
      ],
    });
    const domComposer = {
      count: async () => (domComposerReady ? 1 : 0),
      first: () => domComposer,
      click: async () => {},
      evaluate: async (fn) => fn({ innerText: domTyped }),
    };
    const e2eScopedPage = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      waitForFunction: async () => {},
      locator: () => domComposer,
      keyboard: {
        insertText: async (value) => {
          domEvents.push("type");
          domTyped = value;
        },
        press: async (key) => {
          if (key !== "Enter") return;
          domEvents.push("enter");
          domMessages.push({ text: domTyped, justify: "flex-end" });
          domTyped = "";
        },
      },
      evaluate: async (script) => {
        const source = typeof script === "function" ? script.toString() : String(script);
        if (source.includes("THREADS_DM_RECIPIENT")) return true;
        if (source.includes("THREADS_DM_MESSAGES")) {
          domEvents.push("messages");
          return domMessages.map((row) => ({ ...row }));
        }
        return evalInDom(e2eScopedRoot, source);
      },
    };
    const e2eResult = await sendThreadsDmText(e2eScopedPage, "Halo siap kak", {
      threadUrl: "https://www.threads.com/messages/t/42",
      username: "buyer123",
      beforeSubmit: async () => {
        domEvents.push("reserve");
        expect(domComposerReady).toBe(false);
        return true;
      },
      onSubmitted: async (verified) => {
        domEvents.push(`submitted:${verified}`);
        return true;
      },
    });
    expect(e2eResult.deliveryVerified).toBe(true);
    expect(strayCookieClicks + strayModalClicks + straySidebarClicks).toBe(0);
    expect(domEvents.slice(0, 5)).toEqual([
      "reserve",
      "scoped-accept-click",
      "messages",
      "type",
      "enter",
    ]);
    expect(domEvents[domEvents.length - 1]).toBe("submitted:true");
  });

  test("ignores non-dialog overlay Accept overlapping grid coordinates, matches in-grid Accept and deep (depth<12) Block/Delete peer containers", () => {
    let overlayClicks = 0;
    let inGridClicks = 0;
    let deepClicks = 0;

    const makeOverlayAccept = () =>
      makeNode({
        rect: { top: 280, left: 560, width: 220, height: 120 },
        children: [
          makeNode({
            tag: "button",
            text: "Accept",
            rect: { top: 320, left: 620, width: 90, height: 34 },
            onClick: () => {
              overlayClicks += 1;
            },
          }),
        ],
      });

    // Non-dialog overlay overlapping active grid coordinates must be ignored
    const overlayOnlyRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
        }),
        makeOverlayAccept(),
      ],
    });
    expect(evalInDom(overlayOnlyRoot, THREADS_DM_FIND_ACCEPT_JS)).toBe(0);
    expect(evalInDom(overlayOnlyRoot, THREADS_DM_CLICK_ACCEPT_JS)).toBe(false);
    expect(overlayClicks).toBe(0);

    // Overlay sibling inside a right-pane wrapper alongside a grid containing Block/Delete must still be ignored
    const overlayBesideGridPeersRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          rect: { top: 80, left: 420, width: 760, height: 640 },
          children: [
            makeNode({
              attrs: { role: "grid" },
              rect: { top: 80, left: 420, width: 760, height: 540 },
              children: [
                makeNode({
                  tag: "button",
                  text: "Block",
                  rect: { top: 560, left: 480, width: 90, height: 34 },
                }),
                makeNode({
                  tag: "button",
                  text: "Delete",
                  rect: { top: 560, left: 590, width: 90, height: 34 },
                }),
              ],
            }),
            makeOverlayAccept(),
          ],
        }),
      ],
    });
    expect(evalInDom(overlayBesideGridPeersRoot, THREADS_DM_FIND_ACCEPT_JS)).toBe(0);
    expect(evalInDom(overlayBesideGridPeersRoot, THREADS_DM_CLICK_ACCEPT_JS)).toBe(false);
    expect(overlayClicks).toBe(0);

    // Real in-grid Accept matches uniquely even while the overlay overlaps the same grid
    const inGridWithOverlayRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
          children: [
            makeNode({
              tag: "button",
              text: "Accept",
              rect: { top: 560, left: 700, width: 90, height: 34 },
              onClick: () => {
                inGridClicks += 1;
              },
            }),
          ],
        }),
        makeOverlayAccept(),
      ],
    });
    expect(evalInDom(inGridWithOverlayRoot, THREADS_DM_FIND_ACCEPT_JS)).toBe(1);
    expect(evalInDom(inGridWithOverlayRoot, THREADS_DM_CLICK_ACCEPT_JS)).toBe(true);
    expect(inGridClicks).toBe(1);
    expect(overlayClicks).toBe(0);

    // Accept nested 8 wrappers deep inside a pane container shared with Block/Delete (depth < 12) matches
    let wrappedAccept = makeNode({
      tag: "div",
      attrs: { role: "button" },
      text: "Accept",
      rect: { top: 650, left: 700, width: 90, height: 34 },
      onClick: () => {
        deepClicks += 1;
      },
    });
    for (let i = 0; i < 8; i += 1) {
      wrappedAccept = makeNode({
        rect: { top: 640, left: 440, width: 700, height: 60 },
        children: [wrappedAccept],
      });
    }
    const deepContainerRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
        }),
        makeNode({
          rect: { top: 640, left: 440, width: 700, height: 60 },
          children: [
            makeNode({
              tag: "div",
              attrs: { role: "button" },
              text: "Block",
              rect: { top: 650, left: 480, width: 90, height: 34 },
            }),
            wrappedAccept,
          ],
        }),
      ],
    });
    expect(evalInDom(deepContainerRoot, THREADS_DM_FIND_ACCEPT_JS)).toBe(1);
    expect(evalInDom(deepContainerRoot, THREADS_DM_CLICK_ACCEPT_JS)).toBe(true);
    expect(deepClicks).toBe(1);
  });

  test("header discovery accepts only agreeing visible top-header links in active conversation pane", async () => {
    const grid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 420, width: 760, height: 540 },
      children: [
        // On real Threads web (live-probed), the conversation header lives inside
        // the top band of [role=grid] (r.top < gridRect.top + 140), while profile
        // links mentioned inside message bodies sit below that header band.
        makeNode({
          tag: "a",
          attrs: { href: "/@insidegrid" },
          text: "@insidegrid",
          rect: { top: 260, left: 500, width: 100, height: 24 },
        }),
      ],
    });
    const nav = makeNode({
      tag: "nav",
      rect: { top: 0, left: 0, width: 70, height: 800 },
      children: [
        makeNode({
          tag: "a",
          attrs: { href: "/@myaccount" },
          text: "Profile",
          rect: { top: 20, left: 10, width: 40, height: 40 },
        }),
      ],
    });
    const sidebarLink = makeNode({
      tag: "a",
      attrs: { href: "/@sidebaruser" },
      text: "Sidebar",
      rect: { top: 30, left: 120, width: 100, height: 24 },
    });
    const offscreenLink = makeNode({
      tag: "a",
      attrs: { href: "/@offscreen" },
      text: "Offscreen",
      rect: { top: -30, left: 500, width: 100, height: 24 },
    });
    const postLink = makeNode({
      tag: "a",
      attrs: { href: "/@other/post/abc" },
      text: "Post",
      rect: { top: 24, left: 500, width: 100, height: 24 },
    });

    const validRoot = makeNode({
      children: [
        nav,
        sidebarLink,
        offscreenLink,
        postLink,
        makeNode({
          tag: "a",
          attrs: { href: "/@Buyer123" },
          text: "Avatar",
          rect: { top: 18, left: 440, width: 40, height: 40 },
        }),
        makeNode({
          tag: "a",
          attrs: { href: "/@buyer123/" },
          text: "buyer123",
          rect: { top: 24, left: 490, width: 120, height: 24 },
        }),
        grid,
      ],
    });
    await expect(readThreadsDmHeaderUsername(makeDomPage(validRoot))).resolves.toBe("buyer123");
    await expect(assertThreadsDmRecipient(makeDomPage(validRoot), "buyer123")).resolves.toBe(true);

    const conflictingRoot = makeNode({
      children: [
        makeNode({
          tag: "a",
          attrs: { href: "/@buyer123" },
          text: "buyer123",
          rect: { top: 24, left: 450, width: 100, height: 24 },
        }),
        makeNode({
          tag: "a",
          attrs: { href: "/@stranger" },
          text: "stranger",
          rect: { top: 24, left: 570, width: 100, height: 24 },
        }),
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
        }),
      ],
    });
    await expect(readThreadsDmHeaderUsername(makeDomPage(conflictingRoot))).resolves.toBeNull();
    await expect(assertThreadsDmRecipient(makeDomPage(conflictingRoot), "buyer123")).resolves.toBe(
      false,
    );

    const missingHeaderRoot = makeNode({
      children: [
        nav,
        sidebarLink,
        offscreenLink,
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
        }),
      ],
    });
    await expect(readThreadsDmHeaderUsername(makeDomPage(missingHeaderRoot))).resolves.toBeNull();
    await expect(
      assertThreadsDmRecipient(makeDomPage(missingHeaderRoot), "buyer123"),
    ).resolves.toBe(false);

    // Real-DOM geometry (live-probed): header profile links live inside the
    // right-pane grid top band (r.top < gridRect.top + 140 and r.bottom <= gridRect.top + 180).
    const inGridHeaderRoot = makeNode({
      children: [
        nav,
        sidebarLink,
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 100, left: 420, width: 760, height: 540 },
          children: [
            makeNode({
              tag: "a",
              attrs: { href: "/@Buyer123" },
              text: "Avatar",
              rect: { top: 116, left: 440, width: 40, height: 40 },
            }),
            makeNode({
              tag: "a",
              attrs: { href: "/@buyer123/" },
              text: "buyer123",
              rect: { top: 210, left: 490, width: 120, height: 28 },
            }),
            // Below r.top >= gridRect.top + 140 (240): body mention ignored
            makeNode({
              tag: "a",
              attrs: { href: "/@mentioned_in_body" },
              text: "@mentioned_in_body",
              rect: { top: 240, left: 500, width: 140, height: 24 },
            }),
            // Exceeds r.bottom > gridRect.top + 180 (280): ignored
            makeNode({
              tag: "a",
              attrs: { href: "/@tall_lower_link" },
              text: "@tall_lower_link",
              rect: { top: 230, left: 500, width: 140, height: 60 },
            }),
          ],
        }),
      ],
    });
    await expect(readThreadsDmHeaderUsername(makeDomPage(inGridHeaderRoot))).resolves.toBe(
      "buyer123",
    );
    await expect(assertThreadsDmRecipient(makeDomPage(inGridHeaderRoot), "buyer123")).resolves.toBe(
      true,
    );
  });

  test("extracts message rows, retains unknown-direction rows unverified, excludes header/timestamps, and resists nested flex override", async () => {
    const grid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 420, width: 760, height: 540 },
      children: [
        // In-grid profile header block should be excluded
        makeNode({
          children: [
            makeNode({
              tag: "a",
              attrs: { href: "/@buyer123" },
              text: "Buyer Name",
              rect: { top: 100, left: 650, width: 120, height: 24 },
            }),
            makeNode({
              text: "@buyer123",
              rect: { top: 128, left: 650, width: 100, height: 20 },
            }),
            makeNode({
              tag: "a",
              attrs: { href: "/@buyer123" },
              text: "View profile",
              rect: { top: 152, left: 650, width: 110, height: 28 },
            }),
          ],
        }),
        // Timestamp-only leaves should be excluded
        makeNode({
          children: [
            makeNode({ tag: "span", text: "10:30 AM" }),
            makeNode({ tag: "span", text: "Yesterday 9:15 PM" }),
            makeNode({ tag: "span", text: "Dec 12, 2026" }),
          ],
        }),
        // Outer message list wrapper with column-direction flex must NOT create
        // or override direction evidence
        makeNode({
          style: { display: "flex", flexDirection: "column", justifyContent: "flex-start" },
          children: [
            // Verified incoming bubble (horizontal flex-start)
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              children: [makeNode({ text: "Apa masih ada?" })],
            }),
            // Verified outgoing bubble; in the real Threads DOM the text
            // span carries no alignment of its own (live-probed).
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              directText: "Masih ",
              children: [makeNode({ tag: "span", text: "kak" })],
            }),
            // Outgoing carrier wrapping leaf text plus a sibling nested flex-start timestamp
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              children: [
                makeNode({ text: "Bisa COD hari ini" }),
                makeNode({
                  text: "10:31 AM",
                  style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
                }),
              ],
            }),
            // Unknown-direction row (neither leaf nor direct parent is horizontal flex-start/flex-end)
            makeNode({
              style: { display: "block", justifyContent: "flex-end" },
              children: [
                makeNode({
                  text: "Pesan arah tidak jelas",
                  rect: { top: 320, left: 460, width: 200, height: 24 },
                }),
              ],
            }),
          ],
        }),
      ],
    });
    const root = makeNode({ children: [grid] });
    const rawRows = evalInDom(root, THREADS_DM_MESSAGES_JS);
    expect(rawRows).toEqual([
      { text: "Apa masih ada?", justify: "flex-start" },
      { text: "Masih kak", justify: "flex-end" },
      { text: "Bisa COD hari ini", justify: "flex-end" },
      { text: "Pesan arah tidak jelas", justify: "unknown" },
    ]);

    const mapped = await readThreadsDmMessages(makeDomPage(root), { username: "buyer123" });
    expect(mapped).toEqual([
      {
        messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
        text: "Apa masih ada?",
        isOutgoing: false,
        directionVerified: true,
      },
      {
        messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
        text: "Masih kak",
        isOutgoing: true,
        directionVerified: true,
      },
      {
        messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
        text: "Bisa COD hari ini",
        isOutgoing: true,
        directionVerified: true,
      },
      {
        messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
        text: "Pesan arah tidak jelas",
        isOutgoing: null,
        directionVerified: false,
      },
    ]);
  });

  test("fails closed on nested opposite-direction carriers, ignores column flex, retains non-leaf/media/top-band unknowns, and preserves carrier links", async () => {
    const grid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 420, width: 760, height: 540 },
      children: [
        // Confirmed header chrome in top band (<140px from grid top) -> excluded
        makeNode({
          children: [
            makeNode({
              tag: "a",
              attrs: { href: "/@buyer123" },
              children: [
                makeNode({
                  tag: "img",
                  attrs: { "aria-label": "Profile photo" },
                  rect: { top: 90, left: 600, width: 40, height: 40 },
                }),
              ],
              rect: { top: 90, left: 600, width: 40, height: 40 },
            }),
            makeNode({
              text: "@buyer123",
              rect: { top: 120, left: 650, width: 100, height: 20 },
            }),
            makeNode({
              text: "View profile",
              rect: { top: 145, left: 650, width: 100, height: 20 },
            }),
          ],
        }),
        // Unknown leaf in top band (<140px from grid top) OUTSIDE header chrome -> retained
        makeNode({
          text: "Pesan pertama di top band",
          rect: { top: 110, left: 460, width: 220, height: 24 },
        }),
        // Nested opposite-direction horizontal carriers -> unknown (fail closed)
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
          children: [
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              children: [makeNode({ text: "Konflik arah luar-dalam" })],
            }),
          ],
        }),
        // Reverse disagreement (outer flex-start, inner flex-end) -> unknown
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          children: [
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              children: [makeNode({ text: "Konflik arah masuk-keluar" })],
            }),
          ],
        }),
        // Column-direction flex alone does NOT create verified direction -> unknown
        makeNode({
          style: { display: "flex", flexDirection: "column", justifyContent: "flex-end" },
          children: [makeNode({ text: "Kolom saja bukan carrier" })],
        }),
        // Column-direction child inside horizontal flex carrier does NOT override carrier
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
          children: [
            makeNode({
              style: { display: "flex", flexDirection: "column", justifyContent: "flex-start" },
              children: [makeNode({ text: "Kolom di dalam row tetap outgoing" })],
            }),
          ],
        }),
        // row-reverse horizontal carrier flips main-start/main-end visually (flex-start -> right/outgoing)
        makeNode({
          style: { display: "flex", flexDirection: "row-reverse", justifyContent: "flex-start" },
          children: [makeNode({ text: "Row reverse outgoing" })],
        }),
        // Carrier bubble that merely contains a link stays verified
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
          childNodes: [
            "Cek katalog ",
            makeNode({
              tag: "a",
              attrs: { href: "https://example.com/item" },
              text: "di sini",
            }),
          ],
        }),
        // Non-leaf text block split by <br> outside any carrier -> retained unknown with full innerText
        makeNode({
          childNodes: ["Baris satu", makeNode({ tag: "br" }), "Baris dua"],
          rect: { top: 340, left: 460, width: 200, height: 44 },
        }),
        // Non-leaf text block split by inline spans outside any carrier -> retained once
        makeNode({
          children: [
            makeNode({ tag: "span", text: "Harga " }),
            makeNode({ tag: "strong", text: "15jt" }),
          ],
          rect: { top: 390, left: 460, width: 200, height: 24 },
        }),
        // Standalone control buttons inside grid -> excluded
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          children: [
            makeNode({ tag: "button", text: "Block" }),
            makeNode({ tag: "button", text: "Accept" }),
          ],
        }),
        // Media-only bubbles (img with aria-label, video without aria-label, audio in labeled wrapper)
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          children: [
            makeNode({
              tag: "img",
              attrs: { "aria-label": "Foto unit motor" },
              rect: { top: 430, left: 460, width: 180, height: 120 },
            }),
          ],
        }),
        makeNode({
          children: [
            makeNode({
              tag: "video",
              rect: { top: 560, left: 460, width: 180, height: 120 },
            }),
          ],
        }),
        makeNode({
          attrs: { "aria-label": "Voice note" },
          children: [
            makeNode({
              tag: "audio",
              rect: { top: 690, left: 460, width: 180, height: 40 },
            }),
          ],
        }),
      ],
    });

    const root = makeNode({ children: [grid] });
    const rawRows = evalInDom(root, THREADS_DM_MESSAGES_JS);
    expect(rawRows).toEqual([
      { text: "Pesan pertama di top band", justify: "unknown" },
      { text: "Konflik arah luar-dalam", justify: "unknown" },
      { text: "Konflik arah masuk-keluar", justify: "unknown" },
      { text: "Kolom saja bukan carrier", justify: "unknown" },
      { text: "Kolom di dalam row tetap outgoing", justify: "flex-end" },
      { text: "Row reverse outgoing", justify: "flex-end" },
      { text: "Cek katalog di sini", justify: "flex-end" },
      { text: "Baris satu\nBaris dua", justify: "unknown" },
      { text: "Harga 15jt", justify: "unknown" },
      { text: "Foto unit motor", justify: "unknown" },
      { text: "[media]", justify: "unknown" },
      { text: "Voice note", justify: "unknown" },
    ]);

    const mapped = await readThreadsDmMessages(makeDomPage(root), { username: "buyer123" });
    expect(mapped[mapped.length - 1]).toMatchObject({
      text: "Voice note",
      isOutgoing: null,
      directionVerified: false,
    });
  });

  test("retains URL-only links, shared post cards, clickable media wrappers, and direct text beside nested flex children while excluding header avatars", () => {
    const grid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 420, width: 760, height: 600 },
      children: [
        // Profile-header avatars (in profile link and in top-band clickable wrapper) -> excluded
        makeNode({
          children: [
            makeNode({
              tag: "a",
              attrs: { href: "/@buyer123" },
              rect: { top: 96, left: 450, width: 40, height: 40 },
              children: [
                makeNode({
                  tag: "img",
                  rect: { top: 96, left: 450, width: 40, height: 40 },
                }),
              ],
            }),
            makeNode({
              tag: "div",
              attrs: { role: "button" },
              rect: { top: 96, left: 500, width: 48, height: 48 },
              children: [
                makeNode({
                  tag: "img",
                  rect: { top: 96, left: 500, width: 48, height: 48 },
                }),
              ],
            }),
          ],
        }),
        // URL-only incoming message inside non-profile <a> -> verified flex-start row
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          children: [
            makeNode({
              tag: "a",
              attrs: { href: "https://example.com/motor-vario" },
              text: "https://example.com/motor-vario",
              rect: { top: 250, left: 460, width: 240, height: 24 },
            }),
          ],
        }),
        // Shared post card link inside incoming carrier -> retained with carrier direction
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          children: [
            makeNode({
              tag: "a",
              attrs: { href: "https://www.threads.com/@seller/post/C9abc123" },
              rect: { top: 290, left: 460, width: 280, height: 80 },
              children: [
                makeNode({
                  text: "Honda Vario 160 2024 mulus",
                  rect: { top: 300, left: 470, width: 240, height: 24 },
                }),
              ],
            }),
          ],
        }),
        // Shared post card link outside any carrier -> retained unknown
        makeNode({
          tag: "a",
          attrs: { href: "/@seller/post/C9def456" },
          text: "Shared post tanpa carrier",
          rect: { top: 380, left: 460, width: 240, height: 24 },
        }),
        // Clickable <div role="button"> media wrapper without label -> retained unknown "[media]"
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          children: [
            makeNode({
              tag: "div",
              attrs: { role: "button" },
              rect: { top: 420, left: 460, width: 180, height: 120 },
              children: [
                makeNode({
                  tag: "img",
                  rect: { top: 420, left: 460, width: 180, height: 120 },
                }),
              ],
            }),
          ],
        }),
        // Clickable <div role="button" title="..."> video wrapper -> retained unknown title
        makeNode({
          tag: "div",
          attrs: { role: "button", title: "Video cek mesin" },
          rect: { top: 550, left: 460, width: 180, height: 100 },
          children: [
            makeNode({
              tag: "video",
              rect: { top: 550, left: 460, width: 180, height: 100 },
            }),
          ],
        }),
        // Non-profile <a> wrapping media -> retained unknown "[media]"
        makeNode({
          tag: "a",
          attrs: { href: "https://cdn.example.com/photo.jpg" },
          rect: { top: 660, left: 460, width: 180, height: 100 },
          children: [
            makeNode({
              tag: "img",
              rect: { top: 660, left: 460, width: 180, height: 100 },
            }),
          ],
        }),
        // Native <button> chrome icon -> excluded
        makeNode({
          tag: "button",
          rect: { top: 660, left: 700, width: 28, height: 28 },
          children: [
            makeNode({
              tag: "img",
              rect: { top: 664, left: 704, width: 20, height: 20 },
            }),
          ],
        }),
        // Non-carrier container with direct text beside nested horizontal-flex child -> both retained
        makeNode({
          directText: "Teks langsung di container",
          rect: { top: 770, left: 460, width: 300, height: 60 },
          children: [
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              rect: { top: 795, left: 460, width: 240, height: 24 },
              children: [
                makeNode({
                  text: "Balasan anak flex",
                  rect: { top: 795, left: 460, width: 240, height: 24 },
                }),
              ],
            }),
          ],
        }),
        // Outgoing carrier container with direct text beside nested flex child -> carrier direction preserved
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
          directText: "Teks langsung outgoing",
          rect: { top: 840, left: 460, width: 300, height: 60 },
          children: [
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              rect: { top: 865, left: 460, width: 240, height: 24 },
              children: [
                makeNode({
                  text: "Detail anak outgoing",
                  rect: { top: 865, left: 460, width: 240, height: 24 },
                }),
              ],
            }),
          ],
        }),
        // Container with direct text appearing AFTER a nested flex child -> order preserved
        makeNode({
          rect: { top: 910, left: 460, width: 300, height: 60 },
          childNodes: [
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              rect: { top: 910, left: 460, width: 240, height: 24 },
              children: [
                makeNode({
                  text: "Anak flex duluan",
                  rect: { top: 910, left: 460, width: 240, height: 24 },
                }),
              ],
            }),
            "Teks langsung sesudah flex",
          ],
        }),
      ],
    });

    const root = makeNode({ children: [grid] });
    expect(evalInDom(root, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "https://example.com/motor-vario", justify: "flex-start" },
      { text: "Honda Vario 160 2024 mulus", justify: "flex-start" },
      { text: "Shared post tanpa carrier", justify: "unknown" },
      { text: "[media]", justify: "unknown" },
      { text: "Video cek mesin", justify: "unknown" },
      { text: "[media]", justify: "unknown" },
      { text: "Teks langsung di container", justify: "unknown" },
      { text: "Balasan anak flex", justify: "flex-start" },
      { text: "Teks langsung outgoing", justify: "flex-end" },
      { text: "Detail anak outgoing", justify: "flex-end" },
      { text: "Anak flex duluan", justify: "flex-start" },
      { text: "Teks langsung sesudah flex", justify: "unknown" },
    ]);
  });

  test("selects the active right/composer grid and never reads the left inbox grid", () => {
    const leftInboxGrid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 60, width: 320, height: 640 },
      children: [
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          children: [
            makeNode({
              text: "Pesan salah dari inbox kiri",
              rect: { top: 200, left: 80, width: 260, height: 24 },
            }),
          ],
        }),
      ],
    });
    const rightConversationGrid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 420, width: 760, height: 540 },
      children: [
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          children: [
            makeNode({
              text: "Pesan benar di pane kanan",
              rect: { top: 250, left: 460, width: 260, height: 24 },
            }),
          ],
        }),
      ],
    });
    const composer = makeNode({
      attrs: { contenteditable: "true", role: "textbox" },
      rect: { top: 680, left: 450, width: 700, height: 40 },
    });

    // Two grids + composer overlapping right grid -> reads right grid only
    const twoGridRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [leftInboxGrid, rightConversationGrid, composer],
    });
    expect(evalInDom(twoGridRoot, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Pesan benar di pane kanan", justify: "flex-start" },
    ]);

    // Two grids with no composer -> ambiguous, fails closed
    const twoGridNoComposerRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [leftInboxGrid, rightConversationGrid],
    });
    expect(() => evalInDom(twoGridNoComposerRoot, THREADS_DM_MESSAGES_JS)).toThrow(
      "THREADS_DM_GRID_AMBIGUOUS",
    );

    // Only left grid visible while composer sits in right pane -> fails closed (grid missing)
    const leftOnlyWithComposerRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [leftInboxGrid, composer],
    });
    expect(() => evalInDom(leftOnlyWithComposerRoot, THREADS_DM_MESSAGES_JS)).toThrow(
      "THREADS_DM_GRID_MISSING",
    );

    // Only an inbox list grid (with /messages/t/ thread rows) and no composer -> fails closed
    const inboxListOnlyRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 60, width: 320, height: 640 },
          children: [
            makeNode({
              tag: "a",
              attrs: { href: "/messages/t/42" },
              text: "buyer123\nHalo kak",
              rect: { top: 120, left: 70, width: 280, height: 56 },
            }),
          ],
        }),
      ],
    });
    expect(() => evalInDom(inboxListOnlyRoot, THREADS_DM_MESSAGES_JS)).toThrow(
      "THREADS_DM_GRID_MISSING",
    );

    // No visible grids -> fails closed (grid missing)
    const hiddenGridRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          style: { display: "none" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
          children: [makeNode({ text: "Tersembunyi" })],
        }),
      ],
    });
    expect(() => evalInDom(hiddenGridRoot, THREADS_DM_MESSAGES_JS)).toThrow(
      "THREADS_DM_GRID_MISSING",
    );
  });

  test("retains incoming, multi-line, and real outgoing status replies while excluding trailing outgoing receipts", () => {
    const grid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 420, width: 760, height: 540 },
      children: [
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
          rect: { top: 220, left: 420, width: 760, height: 30 },
          children: [
            makeNode({
              text: "Boleh kirim bukti transfernya kak?",
              rect: { top: 220, left: 860, width: 280, height: 30 },
            }),
          ],
        }),
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          rect: { top: 260, left: 440, width: 120, height: 28 },
          children: [
            makeNode({
              text: "Terkirim",
              rect: { top: 260, left: 440, width: 120, height: 28 },
            }),
          ],
        }),
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          rect: { top: 296, left: 440, width: 100, height: 28 },
          children: [
            makeNode({
              text: "Seen",
              rect: { top: 296, left: 440, width: 100, height: 28 },
            }),
          ],
        }),
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
          rect: { top: 334, left: 440, width: 320, height: 60 },
          children: [
            makeNode({
              text: "Sudah saya transfer ya\nTerkirim\nResi 9981",
              rect: { top: 334, left: 440, width: 320, height: 60 },
            }),
          ],
        }),
        makeNode({
          text: "Terkirim",
          rect: { top: 404, left: 440, width: 100, height: 24 },
        }),
        // Outgoing wrapper with nested flex-end receipt (must NOT demote bubble to unknown)
        makeNode({
          style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
          rect: { top: 440, left: 420, width: 743, height: 48 },
          children: [
            makeNode({
              text: "Terkirim ke alamat kantor",
              rect: { top: 440, left: 860, width: 280, height: 28 },
            }),
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              rect: { top: 470, left: 420, width: 743, height: 18 },
              children: [
                makeNode({
                  text: "Seen",
                  rect: { top: 470, left: 1090, width: 60, height: 18 },
                }),
              ],
            }),
          ],
        }),
        makeNode({
          style: { textAlign: "right" },
          text: "Seen at 10:30 AM",
          rect: { top: 492, left: 420, width: 743, height: 18 },
        }),
        makeNode({
          text: "Seen 1y ago",
          rect: { top: 512, left: 1060, width: 100, height: 18 },
        }),
      ],
    });
    const root = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [grid],
    });

    expect(evalInDom(root, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Boleh kirim bukti transfernya kak?", justify: "flex-end" },
      { text: "Terkirim", justify: "flex-start" },
      { text: "Seen", justify: "flex-start" },
      { text: "Sudah saya transfer ya\nTerkirim\nResi 9981", justify: "flex-start" },
      { text: "Terkirim", justify: "unknown" },
      { text: "Terkirim ke alamat kantor", justify: "flex-end" },
    ]);

    // Real seller one-word reply "Terkirim" right after an incoming buyer message is retained
    const sellerReplyRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
          children: [
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              rect: { top: 220, left: 440, width: 200, height: 28 },
              children: [
                makeNode({
                  text: "Paketnya sudah dikirim kak?",
                  rect: { top: 220, left: 440, width: 200, height: 28 },
                }),
              ],
            }),
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              rect: { top: 260, left: 420, width: 743, height: 28 },
              children: [
                makeNode({
                  text: "Terkirim",
                  rect: { top: 260, left: 1060, width: 90, height: 28 },
                }),
              ],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(sellerReplyRoot, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Paketnya sudah dikirim kak?", justify: "flex-start" },
      { text: "Terkirim", justify: "flex-end" },
    ]);

    // Column-flex align-items:flex-end receipt wrapper and direct text beside nested receiptFlexEl
    const columnReceiptRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
          children: [
            makeNode({
              rect: { top: 210, left: 440, width: 320, height: 40 },
              childNodes: [
                "Halo kak",
                makeNode({
                  style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
                  rect: { top: 230, left: 1080, width: 80, height: 18 },
                  text: "Seen",
                }),
              ],
            }),
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              rect: { top: 260, left: 420, width: 743, height: 28 },
              children: [
                makeNode({
                  text: "Siap dikirim hari ini",
                  rect: { top: 260, left: 960, width: 200, height: 28 },
                }),
              ],
            }),
            makeNode({
              style: { display: "flex", flexDirection: "column", alignItems: "flex-end" },
              rect: { top: 294, left: 420, width: 743, height: 18 },
              children: [
                makeNode({
                  tag: "span",
                  text: "Seen",
                  rect: { top: 294, left: 1110, width: 50, height: 18 },
                }),
              ],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(columnReceiptRoot, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Halo kak", justify: "unknown" },
      { text: "Seen", justify: "flex-end" },
      { text: "Siap dikirim hari ini", justify: "flex-end" },
    ]);

    // Retains buyer "Terkirim" in wide rows beside nested receipts/timestamps or align-self:flex-start,
    // while stripping nested wide block text-align:right trailing receipts.
    const wideChildReproRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
          children: [
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              rect: { top: 200, left: 420, width: 743, height: 28 },
              children: [
                makeNode({
                  text: "Sudah transfer kak?",
                  rect: { top: 200, left: 960, width: 200, height: 28 },
                }),
              ],
            }),
            // Repro 1: wide 743px row with direct text "Terkirim" beside nested receiptFlexEl
            makeNode({
              rect: { top: 236, left: 420, width: 743, height: 32 },
              childNodes: [
                "Terkirim",
                makeNode({
                  style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
                  rect: { top: 248, left: 1080, width: 80, height: 18 },
                  text: "Seen",
                }),
              ],
            }),
            // Repro 2: wide 743px row with direct text "Terkirim" + right timestamp span
            makeNode({
              rect: { top: 276, left: 420, width: 743, height: 28 },
              childNodes: [
                "Terkirim",
                makeNode({
                  tag: "span",
                  rect: { top: 280, left: 1100, width: 50, height: 16 },
                  text: "10:30",
                }),
              ],
            }),
            // Repro 3: column align-items:flex-end container overriding one child to align-self:flex-start
            makeNode({
              style: { display: "flex", flexDirection: "column", alignItems: "flex-end" },
              rect: { top: 312, left: 420, width: 743, height: 24 },
              children: [
                makeNode({
                  tag: "span",
                  style: { alignSelf: "flex-start" },
                  rect: { top: 312, left: 440, width: 70, height: 24 },
                  text: "Terkirim",
                }),
              ],
            }),
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-end" },
              rect: { top: 344, left: 420, width: 743, height: 28 },
              children: [
                makeNode({
                  text: "Oke kak diproses",
                  rect: { top: 344, left: 960, width: 200, height: 28 },
                }),
              ],
            }),
            // Repro 4: full-width outer block > full-width text-align:right inner block "Seen"
            makeNode({
              style: { display: "block" },
              rect: { top: 378, left: 420, width: 743, height: 18 },
              children: [
                makeNode({
                  tag: "span",
                  style: { display: "block", textAlign: "right" },
                  rect: { top: 378, left: 420, width: 743, height: 18 },
                  text: "Seen",
                }),
              ],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(wideChildReproRoot, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Sudah transfer kak?", justify: "flex-end" },
      { text: "Terkirim", justify: "unknown" },
      { text: "Seen", justify: "flex-end" },
      { text: "Terkirim", justify: "unknown" },
      { text: "Terkirim", justify: "unknown" },
      { text: "Oke kak diproses", justify: "flex-end" },
    ]);
  });

  test("scrolls real conversation scroller, ignores overflow:hidden and tiny inner cards, and supports column-reverse", () => {
    const tinyInnerCard = makeNode({
      style: { overflowY: "auto" },
      rect: { top: 260, left: 500, width: 240, height: 90 },
      scrollHeight: 240,
      clientHeight: 90,
      scrollTop: 0,
    });
    const innerScroller = makeNode({
      style: { overflowY: "auto" },
      rect: { top: 120, left: 420, width: 760, height: 480 },
      scrollHeight: 1600,
      clientHeight: 480,
      scrollTop: 0,
      children: [tinyInnerCard],
    });
    const hiddenOuter = makeNode({
      style: { overflowY: "hidden" },
      rect: { top: 80, left: 420, width: 760, height: 540 },
      scrollHeight: 1800,
      clientHeight: 540,
      scrollTop: 0,
      children: [
        makeNode({
          attrs: { role: "grid" },
          style: { overflowY: "hidden" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
          scrollHeight: 1700,
          clientHeight: 540,
          scrollTop: 0,
          children: [innerScroller],
        }),
      ],
    });
    const root = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [hiddenOuter],
    });

    expect(evalInDom(root, THREADS_DM_SCROLL_BOTTOM_JS)).toEqual({
      foundGrid: true,
      scrollable: true,
      atBottom: true,
      wasAtBottom: false,
      moved: true,
      scrollRange: 1120,
    });
    expect(innerScroller.scrollTop).toBe(1120);
    expect(tinyInnerCard.scrollTop).toBe(0);
    expect(hiddenOuter.scrollTop).toBe(0);
    expect(evalInDom(root, THREADS_DM_SCROLL_BOTTOM_JS)).toEqual({
      foundGrid: true,
      scrollable: true,
      atBottom: true,
      wasAtBottom: true,
      moved: false,
      scrollRange: 1120,
    });

    const reverseScroller = makeNode({
      style: { display: "flex", flexDirection: "column-reverse", overflowY: "scroll" },
      rect: { top: 120, left: 420, width: 760, height: 480 },
      scrollHeight: 1400,
      clientHeight: 480,
      scrollTop: -920,
    });
    const reverseRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
          children: [reverseScroller],
        }),
      ],
    });

    expect(evalInDom(reverseRoot, THREADS_DM_SCROLL_BOTTOM_JS)).toEqual({
      foundGrid: true,
      scrollable: true,
      atBottom: true,
      wasAtBottom: false,
      moved: true,
      scrollRange: 920,
    });
    expect(reverseScroller.scrollTop).toBe(0);

    // flex-direction: column-reverse on display: block is NOT reversed in CSS; must scroll to sh
    const blockWithReverseProp = makeNode({
      style: { display: "block", flexDirection: "column-reverse", overflowY: "scroll" },
      rect: { top: 120, left: 420, width: 760, height: 480 },
      scrollHeight: 1400,
      clientHeight: 480,
      scrollTop: 0,
    });
    const blockReverseRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 540 },
          children: [blockWithReverseProp],
        }),
      ],
    });
    expect(evalInDom(blockReverseRoot, THREADS_DM_SCROLL_BOTTOM_JS)).toEqual({
      foundGrid: true,
      scrollable: true,
      atBottom: true,
      wasAtBottom: false,
      moved: true,
      scrollRange: 920,
    });
    expect(blockWithReverseProp.scrollTop).toBe(920);

    // Missing grid fails closed (foundGrid: false, atBottom: false)
    const noGridRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [],
    });
    expect(evalInDom(noGridRoot, THREADS_DM_SCROLL_BOTTOM_JS)).toEqual({
      foundGrid: false,
      scrollable: false,
      atBottom: false,
      wasAtBottom: false,
      moved: false,
      scrollRange: 0,
    });
  });

  test("strips top conversation intro profile card while keeping real messages mentioning followers or Threads metadata", () => {
    const introCardWithMessages = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 640 },
          children: [
            makeNode({
              rect: { top: 96, left: 560, width: 420, height: 150 },
              children: [
                makeNode({
                  tag: "img",
                  attrs: { alt: "kaltimberandai profile picture" },
                  rect: { top: 100, left: 740, width: 56, height: 56 },
                }),
                makeNode({
                  text: "kaltimberandai",
                  rect: { top: 162, left: 690, width: 160, height: 22 },
                }),
                makeNode({
                  text: "Andai aja di Kaltim sini..\n0 followers · Follows you on Threads",
                  rect: { top: 188, left: 590, width: 360, height: 42 },
                }),
                makeNode({
                  tag: "a",
                  attrs: { href: "/@kaltimberandai" },
                  text: "View profile",
                  rect: { top: 234, left: 700, width: 120, height: 32 },
                }),
              ],
            }),
            makeNode({
              style: { display: "flex", justifyContent: "flex-start" },
              rect: { top: 320, left: 440, width: 700, height: 34 },
              children: [
                makeNode({
                  text: "Halo kak, produk masih ready?",
                  rect: { top: 320, left: 440, width: 260, height: 34 },
                }),
              ],
            }),
            makeNode({
              style: { display: "flex", justifyContent: "flex-end" },
              rect: { top: 370, left: 440, width: 700, height: 34 },
              children: [
                makeNode({
                  text: "Ready kak! Akun ini punya 0 followers · Follows you on Threads kok.",
                  rect: { top: 370, left: 660, width: 420, height: 34 },
                }),
              ],
            }),
          ],
        }),
      ],
    });

    expect(evalInDom(introCardWithMessages, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Halo kak, produk masih ready?", justify: "flex-start" },
      {
        text: "Ready kak! Akun ini punya 0 followers · Follows you on Threads kok.",
        justify: "flex-end",
      },
    ]);

    // Intro card with split followers + Following on Threads since rows and no bubbles yet -> empty
    const introOnlyThread = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 640 },
          children: [
            makeNode({
              rect: { top: 110, left: 560, width: 420, height: 140 },
              children: [
                makeNode({
                  text: "Budi Santoso",
                  rect: { top: 120, left: 680, width: 180, height: 22 },
                }),
                makeNode({
                  text: "1.2K followers",
                  rect: { top: 146, left: 680, width: 160, height: 20 },
                }),
                makeNode({
                  text: "Following on Threads since 2026",
                  rect: { top: 170, left: 640, width: 240, height: 20 },
                }),
              ],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(introOnlyThread, THREADS_DM_MESSAGES_JS)).toEqual([]);

    // Real unknown-direction buyer message without intro metadata must never be stripped
    const realUnknownMessage = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 640 },
          children: [
            makeNode({
              text: "Budi Santoso",
              rect: { top: 160, left: 450, width: 160, height: 24 },
            }),
            makeNode({
              text: "Halo min mau tanya harga",
              rect: { top: 196, left: 450, width: 220, height: 24 },
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(realUnknownMessage, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Budi Santoso", justify: "unknown" },
      { text: "Halo min mau tanya harga", justify: "unknown" },
    ]);

    // Header card (profile link + username + bio) above the first bubble is
    // stripped even without followers/Threads meta rows.
    const headerCardThread = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          attrs: { role: "grid" },
          rect: { top: 80, left: 420, width: 760, height: 640 },
          children: [
            makeNode({
              rect: { top: 100, left: 560, width: 420, height: 120 },
              children: [
                makeNode({
                  tag: "a",
                  attrs: { href: "/@buyer123" },
                  rect: { top: 110, left: 680, width: 64, height: 64 },
                  children: [
                    makeNode({
                      tag: "img",
                      rect: { top: 110, left: 680, width: 64, height: 64 },
                    }),
                  ],
                }),
                makeNode({
                  text: "buyer123",
                  rect: { top: 180, left: 660, width: 200, height: 22 },
                }),
                makeNode({
                  text: "Buyer | Jualan motor Berau",
                  rect: { top: 206, left: 610, width: 300, height: 20 },
                }),
              ],
            }),
            makeNode({
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              rect: { top: 260, left: 440, width: 700, height: 40 },
              children: [
                makeNode({
                  text: "Halo kak masih ada?",
                  rect: { top: 264, left: 450, width: 260, height: 24 },
                }),
              ],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(headerCardThread, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Halo kak masih ada?", justify: "flex-start" },
    ]);
  });

  test("resolves pending-request conversation grid deterministically when left inbox is empty and no composer exists", () => {
    const emptyLeftInboxGrid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 60, width: 320, height: 640 },
      children: [
        makeNode({
          text: "No messages yet",
          rect: { top: 240, left: 120, width: 180, height: 24 },
        }),
      ],
    });
    const pendingRequestGrid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 420, width: 760, height: 540 },
      children: [
        makeNode({
          attrs: { role: "row" },
          rect: { top: 180, left: 440, width: 700, height: 40 },
          children: [
            makeNode({
              attrs: { role: "gridcell" },
              style: { display: "flex", flexDirection: "row", justifyContent: "flex-start" },
              rect: { top: 180, left: 440, width: 300, height: 32 },
              children: [
                makeNode({
                  text: "Permintaan pesan pembeli baru",
                  rect: { top: 184, left: 450, width: 260, height: 24 },
                }),
              ],
            }),
          ],
        }),
        makeNode({
          tag: "button",
          text: "Accept",
          rect: { top: 560, left: 700, width: 90, height: 34 },
        }),
      ],
    });
    const emptyInboxWithPendingRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [emptyLeftInboxGrid, pendingRequestGrid],
    });
    expect(evalInDom(emptyInboxWithPendingRoot, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Permintaan pesan pembeli baru", justify: "flex-start" },
    ]);

    // Left inbox grid with list semantics and no /messages/t/ anchors is also excluded cleanly
    const listSemanticLeftGrid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 60, width: 320, height: 640 },
      children: [
        makeNode({
          attrs: { role: "list" },
          rect: { top: 120, left: 70, width: 300, height: 500 },
        }),
      ],
    });
    const listLeftRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [listSemanticLeftGrid, pendingRequestGrid],
    });
    expect(evalInDom(listLeftRoot, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Permintaan pesan pembeli baru", justify: "flex-start" },
    ]);

    // Empty inbox with heading/subtitle inside a plain flex row (no
    // justify-content bubble alignment) must still read as the inbox list,
    // not as message content.
    const subtitleFlexLeftGrid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 60, width: 320, height: 640 },
      children: [
        makeNode({
          style: { display: "flex", flexDirection: "row" },
          rect: { top: 240, left: 120, width: 260, height: 48 },
          children: [
            makeNode({
              text: "No messages yet",
              rect: { top: 240, left: 120, width: 160, height: 24 },
            }),
            makeNode({
              text: "Start a conversation",
              rect: { top: 264, left: 120, width: 180, height: 24 },
            }),
          ],
        }),
      ],
    });
    const subtitleLeftRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [subtitleFlexLeftGrid, pendingRequestGrid],
    });
    expect(evalInDom(subtitleLeftRoot, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Permintaan pesan pembeli baru", justify: "flex-start" },
    ]);

    // Completely blank left grid: neither inbox marker nor message content,
    // so the pending-request grid is the unique message grid.
    const blankLeftGrid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 60, width: 320, height: 640 },
      children: [],
    });
    const blankLeftRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [blankLeftGrid, pendingRequestGrid],
    });
    expect(evalInDom(blankLeftRoot, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Permintaan pesan pembeli baru", justify: "flex-start" },
    ]);
  });

  test("THREADS_DM_FIND_TO_SEARCH_INPUT_JS scopes strictly to right-pane To: input when desktop /messages/new renders 2 Search inputs", () => {
    const leftInboxSearch = makeNode({
      tag: "input",
      attrs: { placeholder: "Search" },
      rect: { top: 64, left: 80, width: 280, height: 36 },
    });
    const rightToSearch = makeNode({
      tag: "input",
      attrs: { placeholder: "Search" },
      rect: { top: 64, left: 480, width: 520, height: 36 },
    });
    const desktopNewMessageRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          rect: { top: 0, left: 60, width: 340, height: 800 },
          children: [
            makeNode({
              tag: "h1",
              text: "Messages",
              rect: { top: 16, left: 80, width: 140, height: 28 },
            }),
            leftInboxSearch,
            makeNode({
              attrs: { role: "grid" },
              rect: { top: 120, left: 60, width: 340, height: 640 },
            }),
          ],
        }),
        makeNode({
          rect: { top: 0, left: 420, width: 820, height: 800 },
          children: [
            makeNode({
              rect: { top: 56, left: 440, width: 720, height: 48 },
              children: [
                makeNode({
                  tag: "span",
                  text: "To:",
                  rect: { top: 68, left: 440, width: 32, height: 24 },
                }),
                rightToSearch,
              ],
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(desktopNewMessageRoot, THREADS_DM_FIND_TO_SEARCH_INPUT_JS)).toEqual({
      count: 1,
      index: 1,
    });

    // Absent To: scope (only inbox search present) -> fails closed (count 0)
    const inboxOnlyRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          rect: { top: 0, left: 60, width: 340, height: 800 },
          children: [
            makeNode({
              tag: "h1",
              text: "Messages",
              rect: { top: 16, left: 80, width: 140, height: 28 },
            }),
            leftInboxSearch,
          ],
        }),
      ],
    });
    expect(evalInDom(inboxOnlyRoot, THREADS_DM_FIND_TO_SEARCH_INPUT_JS)).toEqual({
      count: 0,
      index: -1,
    });

    // Two inputs inside To: container -> ambiguous (count 2, index -1)
    const ambiguousToRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [
        makeNode({
          rect: { top: 56, left: 440, width: 720, height: 48 },
          children: [
            makeNode({
              tag: "span",
              text: "To:",
              rect: { top: 68, left: 440, width: 32, height: 24 },
            }),
            makeNode({
              tag: "input",
              attrs: { placeholder: "Search" },
              rect: { top: 64, left: 480, width: 220, height: 36 },
            }),
            makeNode({
              tag: "input",
              attrs: { placeholder: "Search" },
              rect: { top: 64, left: 720, width: 220, height: 36 },
            }),
          ],
        }),
      ],
    });
    expect(evalInDom(ambiguousToRoot, THREADS_DM_FIND_TO_SEARCH_INPUT_JS)).toEqual({
      count: 2,
      index: -1,
    });
  });
});
