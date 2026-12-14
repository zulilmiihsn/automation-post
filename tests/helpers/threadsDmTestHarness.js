const vm = require("node:vm");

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

module.exports = {
  makeNode,
  evalInDom,
  makeDomPage,
  makePage,
};
