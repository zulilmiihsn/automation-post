const vm = require("node:vm");
const {
  THREADS_DM_MESSAGES_JS,
  assertThreadsDmRecipient,
  classifyThreadsDmMessage,
  isValidThreadsDmUsername,
  normalizeThreadsDmThreadUrl,
  normalizeThreadsUsername,
  readThreadsDmHeaderUsername,
  readThreadsDmInbox,
  readThreadsDmMessages,
  sendThreadsDmText,
} = require("../src/services/threadsDm");

function makeNode({
  tag = "div",
  attrs = {},
  text = "",
  rect = { top: 200, left: 450, width: 200, height: 30 },
  style = {},
  children = [],
  directText = null,
} = {}) {
  const fullRect = {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    right: rect.right ?? rect.left + rect.width,
    bottom: rect.bottom ?? rect.top + rect.height,
  };
  const node = {
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    style: {
      display: "block",
      visibility: "visible",
      opacity: "1",
      justifyContent: "normal",
      ...style,
    },
    rect: fullRect,
    parentElement: null,
    children: [],
    childNodes: [],
    getAttribute(name) {
      return Object.hasOwn(this.attrs, name) ? this.attrs[name] : null;
    },
    getBoundingClientRect() {
      return this.rect;
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    matches(selector) {
      return selector
        .split(",")
        .map((part) => part.trim())
        .some((part) => matchSimpleSelector(this, part));
    },
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll(selector) {
      const results = [];
      const visit = (el) => {
        for (const child of el.children) {
          if (selector === "*" || child.matches(selector)) results.push(child);
          visit(child);
        }
      };
      visit(this);
      return results;
    },
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    },
    get textContent() {
      if (this.childNodes.length) {
        return this.childNodes
          .map((item) => (item.nodeType === 3 ? item.textContent : item.textContent))
          .join("");
      }
      return text;
    },
    get innerText() {
      return this.textContent;
    },
  };
  if (directText !== null) {
    node.childNodes.push({ nodeType: 3, textContent: directText });
  } else if (text && children.length === 0) {
    node.childNodes.push({ nodeType: 3, textContent: text });
  }
  for (const child of children) {
    child.parentElement = node;
    node.children.push(child);
    node.childNodes.push(child);
  }
  return node;
}

function matchSimpleSelector(el, selector) {
  if (selector === "*") return true;
  let remaining = selector;
  const tagMatch = remaining.match(/^([a-z0-9]+)/i);
  if (tagMatch) {
    if (el.tagName !== tagMatch[1].toUpperCase()) return false;
    remaining = remaining.slice(tagMatch[0].length);
  }
  const attrRegex = /\[([^\]=^$*]+)(?:([*^$]?=)"([^"]*)")?\]/g;
  let match;
  let consumed = 0;
  while ((match = attrRegex.exec(remaining)) !== null) {
    consumed += match[0].length;
    const [, attrName, op, expected] = match;
    const actual = el.getAttribute(attrName);
    if (!op) {
      if (actual === null) return false;
    } else if (op === "=") {
      if (actual !== expected) return false;
    } else if (op === "^=") {
      if (actual === null || !actual.startsWith(expected)) return false;
    } else if (op === "*=") {
      if (actual === null || !actual.includes(expected)) return false;
    }
  }
  return consumed === remaining.length;
}

function evalInDom(root, script) {
  const document = {
    querySelectorAll: (selector) => root.querySelectorAll(selector),
    querySelector: (selector) => root.querySelector(selector),
    body: root,
  };
  const sandbox = {
    document,
    window: { innerWidth: 1280, innerHeight: 800 },
    URL,
    Set,
    Map,
    RegExp,
    getComputedStyle: (el) => el.style,
  };
  return vm.runInNewContext(script, sandbox);
}

function makeDomPage(root, url = "https://www.threads.com/messages/t/42") {
  return {
    url: () => url,
    waitForTimeout: async () => {},
    evaluate: async (script) => evalInDom(root, String(script)),
  };
}

function makePage({
  url = "https://www.threads.com/messages/t/42",
  rows = null,
  recipientOk = true,
  inbox = null,
  inboxRequests = null,
  acceptRequest = false,
  composerAvailable = true,
  appendOnEnter = true,
  urlAfterEnter = null,
  recipientAfterEnter = null,
} = {}) {
  const state = {
    url,
    typed: "",
    presses: 0,
    recipientOk,
    rows: rows
      ? rows.map((row) => ({ ...row }))
      : [{ text: "Apa masih ada?", justify: "flex-start" }],
    inboxDefault: inbox || { rows: [], empty: true },
    inboxRequests: inboxRequests || inbox || { rows: [], empty: true },
    inbox: null,
    composerAvailable,
    accepted: false,
  };
  state.inbox = state.inboxDefault;
  const composer = {
    count: async () => (state.composerAvailable ? 1 : 0),
    first: () => composer,
    click: async () => {},
    evaluate: async (fn) => fn({ innerText: state.typed }),
    waitFor: async () => {},
  };
  return {
    state,
    url: () => state.url,
    goto: async (nextUrl) => {
      state.url = nextUrl;
      state.inbox = nextUrl.includes("/requests") ? state.inboxRequests : state.inboxDefault;
    },
    waitForTimeout: async () => {},
    waitForFunction: async () => {},
    keyboard: {
      insertText: async (value) => {
        state.typed = value;
      },
      press: async (key) => {
        if (key !== "Enter") return;
        state.presses += 1;
        if (appendOnEnter) {
          state.rows.push({ text: state.typed, justify: "flex-end" });
        }
        state.typed = "";
        if (urlAfterEnter !== null) state.url = urlAfterEnter;
        if (recipientAfterEnter !== null) state.recipientOk = recipientAfterEnter;
      },
    },
    locator: () => composer,
    getByRole: (_role, options) => {
      const name = options?.name;
      const isAccept = name instanceof RegExp && name.test("Accept");
      if (acceptRequest && isAccept) {
        return {
          count: async () => (state.accepted ? 0 : 1),
          first: () => ({
            click: async () => {
              state.accepted = true;
              state.composerAvailable = true;
            },
          }),
        };
      }
      return { count: async () => 0, first: () => ({ click: async () => {} }) };
    },
    evaluate: async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_RECIPIENT")) {
        return typeof state.recipientOk === "function"
          ? state.recipientOk(source, state)
          : state.recipientOk;
      }
      if (source.includes("THREADS_DM_MESSAGES")) return state.rows.map((row) => ({ ...row }));
      if (source.includes("THREADS_DM_INBOX")) return state.inbox;
      return null;
    },
  };
}

describe("Threads DM guards", () => {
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
      isOutgoing: false,
      directionVerified: false,
    });
    expect(classifyThreadsDmMessage({ justify: "normal" })).toEqual({
      isOutgoing: false,
      directionVerified: false,
    });
    expect(classifyThreadsDmMessage({})).toEqual({
      isOutgoing: false,
      directionVerified: false,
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

  test("reads inbox rows and accepts a genuinely empty inbox", async () => {
    const page = makePage({
      inbox: {
        rows: [{ href: "/messages/t/42/", username: "buyer123", preview: "Apa masih ada?" }],
        empty: false,
      },
    });
    await expect(readThreadsDmInbox(page)).resolves.toEqual([
      {
        href: "https://www.threads.com/messages/t/42",
        username: "buyer123",
        preview: "Apa masih ada?",
      },
    ]);

    const emptyPage = makePage({ inbox: { rows: [], empty: true } });
    await expect(readThreadsDmInbox(emptyPage)).resolves.toEqual([]);

    const brokenPage = makePage({ inbox: { rows: [], empty: false } });
    await expect(readThreadsDmInbox(brokenPage)).rejects.toThrow("THREADS_DM_INBOX_UNRESOLVED");
  });

  test("merges message-request rows into the inbox sync", async () => {
    const page = makePage({
      inbox: { rows: [], empty: true },
      inboxRequests: {
        rows: [{ href: "/messages/t/99/", username: "requser", preview: "halo" }],
        empty: false,
      },
    });
    await expect(readThreadsDmInbox(page)).resolves.toEqual([
      {
        href: "https://www.threads.com/messages/t/99",
        username: "requser",
        preview: "halo",
      },
    ]);
  });

  test("accepts a message request before replying when no composer exists", async () => {
    const page = makePage({ acceptRequest: true, composerAvailable: false });
    const result = await sendThreadsDmText(page, "Halo kak, masih ada", {
      threadUrl: "https://www.threads.com/messages/t/42",
      username: "buyer123",
      beforeSubmit: async () => true,
      onSubmitted: async () => true,
    });
    expect(page.state.accepted).toBe(true);
    expect(result.deliveryVerified).toBe(true);
    expect(page.state.presses).toBe(1);
  });

  test("header discovery accepts only agreeing visible top-header links in active conversation pane", async () => {
    const grid = makeNode({
      attrs: { role: "grid" },
      rect: { top: 80, left: 420, width: 760, height: 540 },
      children: [
        makeNode({
          tag: "a",
          attrs: { href: "/@insidegrid" },
          text: "@insidegrid",
          rect: { top: 90, left: 500, width: 100, height: 24 },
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
        // Outer message list wrapper with flex-start must NOT leak onto unknown rows
        makeNode({
          style: { justifyContent: "flex-start" },
          children: [
            // Verified incoming bubble (direct parent flex-start)
            makeNode({
              style: { justifyContent: "flex-start" },
              children: [makeNode({ text: "Apa masih ada?" })],
            }),
            // Verified outgoing bubble; in the real Threads DOM the text
            // span carries no alignment of its own (live-probed).
            makeNode({
              style: { justifyContent: "flex-end" },
              directText: "Masih ",
              children: [makeNode({ tag: "span", text: "kak" })],
            }),
            // Outgoing carrier wrapping leaf text plus a sibling nested flex-start timestamp
            makeNode({
              style: { justifyContent: "flex-end" },
              children: [
                makeNode({ text: "Bisa COD hari ini" }),
                makeNode({ text: "10:31 AM", style: { justifyContent: "flex-start" } }),
              ],
            }),
            // Unknown-direction row (neither leaf nor direct parent is flex-start/flex-end)
            makeNode({
              style: { justifyContent: "normal" },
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
        isOutgoing: false,
        directionVerified: false,
      },
    ]);
  });

  test("polls briefly before returning empty when bubbles render slowly", async () => {
    let calls = 0;
    const page = {
      url: () => "https://www.threads.com/messages/t/42",
      waitForTimeout: async () => {},
      evaluate: async () => {
        calls += 1;
        return calls < 3 ? [] : [{ text: "Baru muncul", justify: "flex-start" }];
      },
    };
    const messages = await readThreadsDmMessages(page, { username: "buyer123" });
    expect(calls).toBe(3);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      text: "Baru muncul",
      isOutgoing: false,
      directionVerified: true,
    });
  });
});

describe("ThreadsController DM guards", () => {
  function loadController({
    openThreadsSession,
    generateReply = jest.fn(),
    dataService = {},
  } = {}) {
    let ThreadsController;
    const mockDataService = {
      getThreadsAccount: jest.fn().mockResolvedValue({
        id: "acc1",
        name: "Threads 1",
        profile: "p1",
        linked: 1,
      }),
      reserveThreadsDm: jest.fn().mockReturnValue(true),
      updateThreadsDmAttempt: jest.fn().mockReturnValue(true),
      upsertThreadsDmThread: jest.fn().mockReturnValue("k42"),
      addThreadsDmMessage: jest.fn().mockReturnValue(1),
      getThreadsDmFollowupCandidates: jest.fn().mockReturnValue([]),
      bumpThreadsDmFollowup: jest.fn().mockReturnValue(true),
      ...dataService,
    };
    jest.isolateModules(() => {
      const actualBrowser = jest.requireActual("../src/services/threadsBrowser");
      jest.doMock("../src/web/services/dataService", () => mockDataService);
      jest.doMock("../src/web/services/queueService", () => ({
        isAnyRunning: jest.fn(() => false),
      }));
      jest.doMock("../src/web/services/threadsInteractionStore", () => ({}));
      jest.doMock("../src/services/threadsBrowser", () => ({
        ...actualBrowser,
        openThreadsSession,
      }));
      jest.doMock("../src/services/chatReplyService", () => ({
        generateReply,
      }));
      ThreadsController = require("../src/web/controllers/ThreadsController");
    });
    return { ThreadsController, mockDataService };
  }

  function makeRes() {
    return {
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
  }

  test("threadUrl mode fails closed (409) before reading/reserving when header username is missing", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/42",
      rows: [{ text: "Apa masih ada?", justify: "flex-start" }],
    });
    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });

    const res = makeRes();
    await ThreadsController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          threadUrl: "https://www.threads.com/messages/t/42",
          text: "Halo kak",
        },
      },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(mockDataService.reserveThreadsDm).not.toHaveBeenCalled();
    expect(page.state.presses).toBe(0);
  });

  test("threadUrl mode verifies header counterpart and persists real messageId on verified send", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/42",
      rows: [{ text: "Apa masih ada?", justify: "flex-start" }],
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer123";
      return origEval(script);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });

    const res = makeRes();
    await ThreadsController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          threadUrl: "https://www.threads.com/messages/t/42",
          text: "Halo kak",
        },
      },
      res,
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.deliveryVerified).toBe(true);
    expect(res.body.messageId).toMatch(/^[a-f0-9]{32}$/);
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/42",
      expect.any(String),
      "submitted",
    );
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith("k42", "bot", "Halo kak", {
      messageId: res.body.messageId,
      directionVerified: true,
    });
  });

  test("username mode keeps already-sent exact-text guard before reserving", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages",
      inbox: {
        rows: [{ href: "/messages/t/42", username: "buyer123", preview: "Masih ada kak" }],
        empty: false,
      },
      rows: [{ text: "Masih ada kak", justify: "flex-end" }],
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer123";
      return origEval(script);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });

    const res = makeRes();
    await ThreadsController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          username: "buyer123",
          text: "Masih ada kak",
        },
      },
      res,
    );
    expect(res.statusCode).toBe(409);
    expect(mockDataService.reserveThreadsDm).not.toHaveBeenCalled();
    expect(page.state.presses).toBe(0);
  });

  test("username mode canonicalizes existing inbox thread URL for reservation and persists verified messageId", async () => {
    const crypto = require("node:crypto");
    const page = makePage({
      url: "https://www.threads.com/messages",
      inbox: {
        rows: [{ href: "/messages/t/42", username: "buyer123", preview: "Apa masih ada?" }],
        empty: false,
      },
      rows: [{ text: "Apa masih ada?", justify: "flex-start" }],
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer123";
      return origEval(script);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });

    const res = makeRes();
    await ThreadsController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          username: "@Buyer123",
          text: "Masih ada kak",
        },
      },
      res,
    );

    const expectedIncomingHash = crypto
      .createHash("sha256")
      .update("Apa masih ada?", "utf8")
      .digest("hex");
    expect(res.statusCode).toBe(200);
    expect(res.body.deliveryVerified).toBe(true);
    expect(res.body.messageId).toMatch(/^[a-f0-9]{32}$/);
    expect(mockDataService.reserveThreadsDm).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/42",
      expectedIncomingHash,
    );
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/42",
      expectedIncomingHash,
      "submitted",
    );
    expect(mockDataService.upsertThreadsDmThread).toHaveBeenCalledWith(
      expect.objectContaining({
        accountId: "acc1",
        username: "buyer123",
        href: "https://www.threads.com/messages/t/42",
      }),
    );
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith(
      "k42",
      "bot",
      "Masih ada kak",
      {
        messageId: res.body.messageId,
        directionVerified: true,
      },
    );
  });

  test("username mode reserves under final canonical URL after genuinely new conversation send", async () => {
    const crypto = require("node:crypto");
    const page = makePage({
      url: "https://www.threads.com/messages",
      inbox: { rows: [], empty: true },
      rows: [],
      recipientOk: true,
      appendOnEnter: true,
      urlAfterEnter: "https://www.threads.com/messages/t/88",
    });
    const searchInput = {
      count: async () => 1,
      nth: () => searchInput,
      boundingBox: async () => ({ x: 460, y: 60, width: 200, height: 32 }),
      click: async () => {},
      fill: async () => {},
    };
    const origLocator = page.locator;
    page.locator = (selector) =>
      selector === 'input[placeholder="Search"]' ? searchInput : origLocator(selector);
    const origEval = page.evaluate;
    page.evaluate = async (script, arg) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("target.click()")) return true;
      return origEval(script, arg);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
    });

    const res = makeRes();
    await ThreadsController.sendDmMessage(
      {
        body: {
          accountId: "acc1",
          username: "newbuyer",
          text: "Halo kak",
        },
      },
      res,
    );

    const expectedHash = crypto
      .createHash("sha256")
      .update("new\0newbuyer\0Halo kak", "utf8")
      .digest("hex");
    expect(res.statusCode).toBe(200);
    expect(res.body.deliveryVerified).toBe(true);
    expect(mockDataService.reserveThreadsDm).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/new/@newbuyer",
      expectedHash,
    );
    expect(mockDataService.reserveThreadsDm).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/88",
      expectedHash,
    );
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/88",
      expectedHash,
      "submitted",
    );
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith("k42", "bot", "Halo kak", {
      messageId: res.body.messageId,
      directionVerified: true,
    });
  });

  test("runDmFollowup leaves attempt unverified and does not bump when deliveryVerified is false", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/42",
      rows: [{ text: "Masih berminat kak?", justify: "flex-end" }],
      appendOnEnter: false,
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer123";
      return origEval(script);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      generateReply: jest.fn().mockResolvedValue({ reply: "Halo kak, ada update?" }),
      dataService: {
        getThreadsDmFollowupCandidates: jest.fn().mockReturnValue([
          {
            key: "k42",
            account_id: "acc1",
            username: "buyer123",
            href: "https://www.threads.com/messages/t/42",
          },
        ]),
      },
    });

    const res = makeRes();
    await ThreadsController.runDmFollowup({}, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, handled: 0, uncertain: true });
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/42",
      expect.any(String),
      "unverified",
    );
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith(
      "k42",
      "bot",
      "Halo kak, ada update?",
      {
        messageId: null,
        directionVerified: false,
      },
    );
    expect(mockDataService.bumpThreadsDmFollowup).not.toHaveBeenCalled();
  });

  test("runDmFollowup bumps counter and persists messageId when deliveryVerified is true", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/42",
      rows: [{ text: "Masih berminat kak?", justify: "flex-end" }],
      appendOnEnter: true,
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer123";
      return origEval(script);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      generateReply: jest.fn().mockResolvedValue({ reply: "Unit masih ready ya kak" }),
      dataService: {
        getThreadsDmFollowupCandidates: jest.fn().mockReturnValue([
          {
            key: "k42",
            account_id: "acc1",
            username: "buyer123",
            href: "https://www.threads.com/messages/t/42",
          },
        ]),
      },
    });

    const res = makeRes();
    await ThreadsController.runDmFollowup({}, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, handled: 1, uncertain: false });
    expect(mockDataService.updateThreadsDmAttempt).toHaveBeenCalledWith(
      "acc1",
      "https://www.threads.com/messages/t/42",
      expect.any(String),
      "submitted",
    );
    expect(mockDataService.addThreadsDmMessage).toHaveBeenCalledWith(
      "k42",
      "bot",
      "Unit masih ready ya kak",
      {
        messageId: expect.stringMatching(/^[a-f0-9]{32}$/),
        directionVerified: true,
      },
    );
    expect(mockDataService.bumpThreadsDmFollowup).toHaveBeenCalledWith("k42");
  });
});
