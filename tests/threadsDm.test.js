const vm = require("node:vm");
const {
  THREADS_DM_CLICK_ACCEPT_JS,
  THREADS_DM_FIND_ACCEPT_JS,
  THREADS_DM_INBOX_JS,
  THREADS_DM_MESSAGES_JS,
  THREADS_DM_SCROLL_BOTTOM_JS,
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
  childNodes = null,
  onClick = null,
  scrollHeight = null,
  clientHeight = null,
  scrollTop = 0,
  clampScrollTop = null,
} = {}) {
  const fullRect = {
    top: rect.top,
    left: rect.left,
    width: rect.width,
    height: rect.height,
    right: rect.right ?? rect.left + rect.width,
    bottom: rect.bottom ?? rect.top + rect.height,
  };
  let currentScrollTop = scrollTop;
  const node = {
    tagName: tag.toUpperCase(),
    attrs: { ...attrs },
    style: {
      display: "block",
      flexDirection: "row",
      visibility: "visible",
      opacity: "1",
      justifyContent: "normal",
      overflowY: "visible",
      ...style,
    },
    rect: fullRect,
    scrollHeight: scrollHeight ?? fullRect.height,
    clientHeight: clientHeight ?? fullRect.height,
    get scrollTop() {
      return currentScrollTop;
    },
    set scrollTop(value) {
      if (typeof clampScrollTop === "function") {
        currentScrollTop = clampScrollTop(value, this);
        return;
      }
      const maxScroll = Math.max(0, this.scrollHeight - this.clientHeight);
      currentScrollTop = Math.max(0, Math.min(Number(value) || 0, maxScroll));
    },
    parentElement: null,
    children: [],
    childNodes: [],
    click() {
      if (typeof onClick === "function") onClick(this);
    },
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
      if (this.tagName === "BR") return "\n";
      if (this.childNodes.length) {
        return this.childNodes
          .map((item) => (item.nodeType === 3 ? item.textContent : item.innerText))
          .join("");
      }
      return text;
    },
  };
  if (Array.isArray(childNodes)) {
    for (const item of childNodes) {
      if (typeof item === "string") {
        node.childNodes.push({ nodeType: 3, textContent: item });
      } else if (item) {
        item.parentElement = node;
        node.children.push(item);
        node.childNodes.push(item);
      }
    }
  } else {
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
  scopedAcceptCount = null,
  composerAvailable = true,
  composerAfterAccept = true,
  appendOnEnter = true,
  urlAfterEnter = null,
  recipientAfterEnter = null,
  urlAfterAccept = null,
  recipientAfterAccept = null,
  rowsAfterAccept = null,
  events = null,
} = {}) {
  const state = {
    url,
    typed: "",
    presses: 0,
    recipientOk,
    rows: rows
      ? rows.map((row) => ({ ...row }))
      : [{ text: "Apa masih ada?", justify: "flex-start" }],
    inboxDefault: inbox || { rows: [], emptyInbox: true, emptyRequests: false },
    inboxRequests: inboxRequests || { rows: [], emptyInbox: false, emptyRequests: true },
    inbox: null,
    composerAvailable,
    accepted: false,
    acceptClicks: 0,
  };
  state.inbox = state.inboxDefault;
  const composer = {
    count: async () => (state.composerAvailable ? 1 : 0),
    first: () => composer,
    click: async () => {},
    evaluate: async (fn) => fn({ innerText: state.typed }),
    waitFor: async () => {},
  };
  const currentAcceptCount = () => {
    if (typeof scopedAcceptCount === "number") return state.accepted ? 0 : scopedAcceptCount;
    return acceptRequest && !state.accepted ? 1 : 0;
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
        if (events) events.push("type");
        state.typed = value;
      },
      press: async (key) => {
        if (key !== "Enter") return;
        if (events) events.push("enter");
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
    getByRole: () => ({ count: async () => 0, first: () => ({ click: async () => {} }) }),
    evaluate: async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_RECIPIENT")) {
        return typeof state.recipientOk === "function"
          ? state.recipientOk(source, state)
          : state.recipientOk;
      }
      if (source.includes("THREADS_DM_ACCEPT_COUNT")) {
        return currentAcceptCount();
      }
      if (source.includes("THREADS_DM_ACCEPT_CLICK")) {
        if (currentAcceptCount() !== 1) return false;
        if (events) events.push("accept");
        state.accepted = true;
        state.acceptClicks += 1;
        state.composerAvailable = composerAfterAccept;
        if (urlAfterAccept !== null) state.url = urlAfterAccept;
        if (recipientAfterAccept !== null) state.recipientOk = recipientAfterAccept;
        if (rowsAfterAccept !== null) state.rows = rowsAfterAccept.map((row) => ({ ...row }));
        return true;
      }
      if (source.includes("THREADS_DM_MESSAGES")) {
        if (events) events.push("messages");
        return state.rows.map((row) => ({ ...row }));
      }
      if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
        return {
          foundGrid: true,
          scrollable: false,
          atBottom: true,
          wasAtBottom: true,
          moved: false,
          scrollRange: 0,
        };
      }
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
        isOutgoing: false,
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
      isOutgoing: false,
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

    // Two grids with no composer (pending message request) -> reads right grid only
    const twoGridNoComposerRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [leftInboxGrid, rightConversationGrid],
    });
    expect(evalInDom(twoGridNoComposerRoot, THREADS_DM_MESSAGES_JS)).toEqual([
      { text: "Pesan benar di pane kanan", justify: "flex-start" },
    ]);

    // Only left grid visible while composer sits in right pane -> fails closed ([])
    const leftOnlyWithComposerRoot = makeNode({
      rect: { top: 0, left: 0, width: 1280, height: 800 },
      children: [leftInboxGrid, composer],
    });
    expect(evalInDom(leftOnlyWithComposerRoot, THREADS_DM_MESSAGES_JS)).toEqual([]);

    // Only an inbox list grid (with /messages/t/ thread rows) and no composer -> fails closed ([])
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
    expect(evalInDom(inboxListOnlyRoot, THREADS_DM_MESSAGES_JS)).toEqual([]);

    // No visible grids -> returns []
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
    expect(evalInDom(hiddenGridRoot, THREADS_DM_MESSAGES_JS)).toEqual([]);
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
      getThreadsDmThreadByUsername: jest.fn().mockReturnValue(null),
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
        emptyInbox: false,
        emptyRequests: false,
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
        emptyInbox: false,
        emptyRequests: false,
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

    const expectedMessageId = crypto
      .createHash("sha1")
      .update(
        ["https://www.threads.com/messages/t/42", "in", "Apa masih ada?", 0].join("\0"),
        "utf8",
      )
      .digest("hex")
      .slice(0, 32);
    const expectedIncomingHash = crypto
      .createHash("sha256")
      .update(`${expectedMessageId}\0Apa masih ada?`, "utf8")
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
      inbox: { rows: [], emptyInbox: true, emptyRequests: false },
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
      .update("new\0newbuyer\0\0Halo kak", "utf8")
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

  test("syncDmThreads reads header username before scrolling and sets overwriteUsername accordingly", async () => {
    const callOrder = [];
    const page = makePage({
      url: "https://www.threads.com/messages",
      inbox: {
        rows: [
          { href: "/messages/t/71", username: "Budi Display", preview: "Halo 1" },
          { href: "/messages/t/72", username: "Siti", preview: "Halo 2" },
        ],
        emptyInbox: false,
        emptyRequests: true,
      },
      rows: [{ text: "Halo kak", justify: "flex-start" }],
    });
    const origEval = page.evaluate;
    page.evaluate = async (script, arg) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) {
        callOrder.push(`header:${page.url()}`);
        return page.url().endsWith("/71") ? "budi_canonical" : null;
      }
      if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
        callOrder.push(`scroll:${page.url()}`);
        return { scrollable: false, atBottom: true };
      }
      return origEval(script, arg);
    };

    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      dataService: {
        getThreadsAccounts: jest
          .fn()
          .mockResolvedValue([{ id: "acc1", name: "Threads 1", profile: "p1", linked: 1 }]),
        listThreadsDmThreads: jest.fn().mockReturnValue([]),
      },
    });

    const res = makeRes();
    await ThreadsController.syncDmThreads({}, res);

    expect(res.statusCode).toBe(200);
    expect(callOrder.indexOf("header:https://www.threads.com/messages/t/71")).toBeLessThan(
      callOrder.indexOf("scroll:https://www.threads.com/messages/t/71"),
    );
    expect(mockDataService.upsertThreadsDmThread).toHaveBeenCalledWith(
      expect.objectContaining({
        href: "https://www.threads.com/messages/t/71",
        username: "budi_canonical",
        overwriteUsername: true,
      }),
    );
    expect(mockDataService.upsertThreadsDmThread).toHaveBeenCalledWith(
      expect.objectContaining({
        href: "https://www.threads.com/messages/t/72",
        username: "Siti",
        overwriteUsername: false,
      }),
    );
  });

  test("username mode guardHash blocks duplicate retry, allows new repeated buyer message, blocks unknown-bubble retry, and rolls back on throw", async () => {
    const crypto = require("node:crypto");
    const firstGuardHash = crypto
      .createHash("sha256")
      .update(["u", "buyer123", "Apa masih ada?", "1", "Masih ada kak"].join("\0"), "utf8")
      .digest("hex");

    // 1. Duplicate retry on same 1st occurrence -> blocked 409
    const makeThreadPage = (rows) => {
      const page = makePage({
        url: "https://www.threads.com/messages/t/42",
        rows,
        recipientOk: true,
        appendOnEnter: true,
      });
      const origEval = page.evaluate;
      page.evaluate = async (script) => {
        const source = typeof script === "function" ? script.toString() : String(script);
        if (source.includes("THREADS_DM_HEADER")) return "buyer123";
        return origEval(script);
      };
      return page;
    };

    {
      const page = makeThreadPage([{ text: "Apa masih ada?", justify: "flex-start" }]);
      const { ThreadsController, mockDataService } = loadController({
        openThreadsSession: jest.fn().mockResolvedValue({
          page,
          browser: { close: async () => {} },
        }),
        dataService: {
          getThreadsDmThreadByUsername: jest.fn().mockReturnValue({
            thread: { href: "https://www.threads.com/messages/t/42", username: "buyer123" },
            ambiguous: false,
          }),
          hasThreadsDmAttempt: jest.fn((_acc, hash) => hash === firstGuardHash),
        },
      });
      const res = makeRes();
      await ThreadsController.sendDmMessage(
        { body: { accountId: "acc1", username: "buyer123", text: "Masih ada kak" } },
        res,
      );
      expect(res.statusCode).toBe(409);
      expect(mockDataService.reserveThreadsDm).not.toHaveBeenCalled();
    }

    // 2. New repeated buyer message ("Apa masih ada?" occurrence 2) -> allowed!
    {
      const page = makeThreadPage([
        { text: "Apa masih ada?", justify: "flex-start" },
        { text: "Masih ada kak", justify: "flex-end" },
        { text: "Apa masih ada?", justify: "flex-start" },
      ]);
      const { ThreadsController } = loadController({
        openThreadsSession: jest.fn().mockResolvedValue({
          page,
          browser: { close: async () => {} },
        }),
        dataService: {
          getThreadsDmThreadByUsername: jest.fn().mockReturnValue({
            thread: { href: "https://www.threads.com/messages/t/42", username: "buyer123" },
            ambiguous: false,
          }),
          hasThreadsDmAttempt: jest.fn((_acc, hash) => hash === firstGuardHash),
        },
      });
      const res = makeRes();
      await ThreadsController.sendDmMessage(
        { body: { accountId: "acc1", username: "buyer123", text: "Masih ada kak" } },
        res,
      );
      expect(res.statusCode).toBe(200);
      expect(res.body.deliveryVerified).toBe(true);
    }

    // 3. Unverified send that landed with justify:'unknown' -> retry blocked 409
    {
      const page = makeThreadPage([{ text: "Halo kak", justify: "unknown" }]);
      const { ThreadsController, mockDataService } = loadController({
        openThreadsSession: jest.fn().mockResolvedValue({
          page,
          browser: { close: async () => {} },
        }),
        dataService: {
          getThreadsDmThreadByUsername: jest.fn().mockReturnValue({
            thread: { href: "https://www.threads.com/messages/t/42", username: "buyer123" },
            ambiguous: false,
          }),
          hasThreadsDmAttempt: jest.fn(() => false),
        },
      });
      const res = makeRes();
      await ThreadsController.sendDmMessage(
        { body: { accountId: "acc1", username: "buyer123", text: "Halo kak" } },
        res,
      );
      expect(res.statusCode).toBe(409);
      expect(mockDataService.reserveThreadsDm).not.toHaveBeenCalled();
    }

    // 4. Second reserveThreadsDm throws -> rolls back primary attemptHash
    {
      const page = makeThreadPage([{ text: "Apa masih ada?", justify: "flex-start" }]);
      const deleteThreadsDmAttempt = jest.fn().mockReturnValue(true);
      let reserveCount = 0;
      const { ThreadsController } = loadController({
        openThreadsSession: jest.fn().mockResolvedValue({
          page,
          browser: { close: async () => {} },
        }),
        dataService: {
          getThreadsDmThreadByUsername: jest.fn().mockReturnValue({
            thread: { href: "https://www.threads.com/messages/t/42", username: "buyer123" },
            ambiguous: false,
          }),
          hasThreadsDmAttempt: jest.fn(() => false),
          deleteThreadsDmAttempt,
          reserveThreadsDm: jest.fn(() => {
            reserveCount += 1;
            if (reserveCount === 2) throw new Error("SQLITE_BUSY");
            return true;
          }),
        },
      });
      const res = makeRes();
      await ThreadsController.sendDmMessage(
        { body: { accountId: "acc1", username: "buyer123", text: "Masih ada kak" } },
        res,
      );
      expect(res.statusCode).toBe(409);
      expect(deleteThreadsDmAttempt).toHaveBeenCalledTimes(1);
    }
  });

  test("runDmFollowup skips candidate on THREADS_DM_SCROLL_NOT_BOTTOM without uncertain and continues batch", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/41",
      rows: [{ text: "Masih berminat kak?", justify: "flex-end" }],
      appendOnEnter: true,
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) {
        return page.url().endsWith("/41") ? "buyer41" : "buyer42";
      }
      if (source.includes("THREADS_DM_SCROLL_BOTTOM")) {
        return page.url().endsWith("/41")
          ? { scrollable: true, atBottom: false }
          : { scrollable: true, atBottom: true };
      }
      return origEval(script);
    };

    const touchThreadsDmFollowupSkip = jest.fn().mockReturnValue(true);
    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      generateReply: jest.fn().mockResolvedValue({ reply: "Halo kak, unit masih ready" }),
      dataService: {
        touchThreadsDmFollowupSkip,
        getThreadsDmFollowupCandidates: jest.fn().mockReturnValue([
          {
            key: "k41",
            account_id: "acc1",
            username: "buyer41",
            href: "https://www.threads.com/messages/t/41",
          },
          {
            key: "k42",
            account_id: "acc1",
            username: "buyer42",
            href: "https://www.threads.com/messages/t/42",
          },
        ]),
      },
    });

    const res = makeRes();
    await ThreadsController.runDmFollowup({}, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, handled: 1, uncertain: false });
    expect(touchThreadsDmFollowupSkip).toHaveBeenCalledWith("k41");
    expect(mockDataService.bumpThreadsDmFollowup).toHaveBeenCalledWith("k42");
  });

  test("runDmFollowup touches skip cooldown when last message is non-outgoing and already stored", async () => {
    const page = makePage({
      url: "https://www.threads.com/messages/t/41",
      rows: [{ text: "Sudah saya simpan sebelumnya", justify: "flex-start" }],
      recipientOk: true,
    });
    const origEval = page.evaluate;
    page.evaluate = async (script) => {
      const source = typeof script === "function" ? script.toString() : String(script);
      if (source.includes("THREADS_DM_HEADER")) return "buyer41";
      return origEval(script);
    };

    const touchThreadsDmFollowupSkip = jest.fn().mockReturnValue(true);
    const { ThreadsController, mockDataService } = loadController({
      openThreadsSession: jest.fn().mockResolvedValue({
        page,
        browser: { close: async () => {} },
      }),
      dataService: {
        touchThreadsDmFollowupSkip,
        addThreadsDmMessage: jest.fn().mockReturnValue(null),
        getThreadsDmFollowupCandidates: jest.fn().mockReturnValue([
          {
            key: "k41",
            account_id: "acc1",
            username: "buyer41",
            href: "https://www.threads.com/messages/t/41",
          },
        ]),
      },
    });

    const res = makeRes();
    await ThreadsController.runDmFollowup({}, res);

    expect(res.statusCode).toBe(200);
    expect(res.body).toEqual({ success: true, handled: 0, uncertain: false });
    expect(touchThreadsDmFollowupSkip).toHaveBeenCalledWith("k41");
    expect(mockDataService.bumpThreadsDmFollowup).not.toHaveBeenCalled();
  });
});
