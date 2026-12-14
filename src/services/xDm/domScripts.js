/* global document, window, getComputedStyle */
const { serializeBrowserScript } = require("../threadsDm/scripts/serialize");

/** @param {any} el */
function hasVisibleBox(el) {
  if (!el || typeof el.getBoundingClientRect !== "function") return false;
  const r = el.getBoundingClientRect();
  if (!r || r.width <= 0 || r.height <= 0) return false;
  if (typeof getComputedStyle === "function") {
    const style = getComputedStyle(el);
    if (
      style &&
      (style.display === "none" || style.visibility === "hidden" || style.opacity === "0")
    ) {
      return false;
    }
  }
  return true;
}

/** @param {any} el */
function isVisibleInViewport(el) {
  if (!hasVisibleBox(el)) return false;
  const r = el.getBoundingClientRect();
  if (r.top < 0 || r.bottom <= 0 || r.left < 0 || r.right <= 0) return false;
  if (typeof window !== "undefined") {
    if (window.innerWidth > 0 && r.left >= window.innerWidth) return false;
    if (window.innerHeight > 0 && r.top >= window.innerHeight) return false;
  }
  return true;
}

function selectActiveDmViewport() {
  const candidates = /** @type {any[]} */ ([
    ...document.querySelectorAll('[data-testid="DmActivityViewport"]'),
  ]).filter(hasVisibleBox);
  if (candidates.length > 0) {
    candidates.sort((a, b) => {
      const ra = a.getBoundingClientRect();
      const rb = b.getBoundingClientRect();
      return rb.width * rb.height - ra.width * ra.height;
    });
    return candidates[0];
  }
  const scrollers = /** @type {any[]} */ ([
    ...document.querySelectorAll('[data-testid="DmScrollerContainer"]'),
  ]).filter(hasVisibleBox);
  if (scrollers.length > 0) return scrollers[0];
  return null;
}

function readDmStateDom() {
  const bodyText = String(document.body?.innerText || "");
  const hasPinInput = Boolean(
    document.querySelector(
      '[data-testid="pin-input"], input[autocomplete="one-time-code"], input[name="pin"], input[name="passcode"]',
    ),
  );
  const hasPinText =
    /enter\s+(?:your\s+)?(?:pin|passcode)|create\s+a\s+passcode|unlock\s+(?:your\s+)?(?:messages|chat)|encrypted\s+direct\s+messages.*(?:pin|passcode)|masukkan\s+(?:pin|kode\s+sandi)|buat\s+kode\s+sandi/i.test(
      bodyText,
    );
  const pinRequired = hasPinInput || hasPinText;

  const hasRestrictedText =
    /you\s+can\s+no\s+longer\s+send\s+direct\s+messages|cannot\s+send\s+direct\s+messages|can't\s+message\s+this\s+account|this\s+account\s+can't\s+be\s+messaged|tidak\s+dapat\s+lagi\s+mengirim\s+pesan\s+langsung|tidak\s+bisa\s+mengirim\s+pesan/i.test(
      bodyText,
    );
  const composer = document.querySelector('[data-testid="dmComposerTextInput"]');
  const composerDisabled = Boolean(
    composer &&
    (composer.getAttribute("aria-disabled") === "true" ||
      composer.getAttribute("contenteditable") === "false" ||
      composer.getAttribute("disabled") !== null),
  );
  const restricted = hasRestrictedText || composerDisabled;

  const hasChallengeIframe = Boolean(
    document.querySelector(
      'iframe[src*="arkose"], iframe[src*="funcaptcha"], iframe[src*="turnstile"], iframe[src*="captcha"]',
    ),
  );
  const hasChallengeText =
    /verify\s+your\s+identity|your\s+account\s+has\s+been\s+locked|authenticate\s+your\s+account|are\s+you\s+a\s+robot/i.test(
      bodyText,
    );
  const challengeRequired = hasChallengeIframe || hasChallengeText;

  return { pinRequired, restricted, challengeRequired };
}

function readInboxDom() {
  const state = readDmStateDom();
  const RESERVED_DM_PATHS = new Set(["compose", "settings", "requests", "media"]);
  const RESERVED_USERS = new Set([
    "home",
    "explore",
    "notifications",
    "messages",
    "settings",
    "search",
    "compose",
    "login",
    "i",
    "account",
  ]);
  const extractHandle = (row) => {
    const spans = /** @type {any[]} */ ([...row.querySelectorAll("span")]);
    for (const span of spans) {
      const text = String(span.innerText || span.textContent || "").trim();
      const match = text.match(/^@([a-z0-9_]{1,15})$/i);
      if (match && !RESERVED_USERS.has(match[1].toLowerCase())) {
        return match[1].toLowerCase();
      }
    }
    const links = /** @type {any[]} */ ([...row.querySelectorAll("a[href]")]);
    for (const link of links) {
      const href = String(link.getAttribute("href") || "").trim();
      const match = href.match(/^\/([a-z0-9_]{1,15})\/?$/i);
      if (match && !RESERVED_USERS.has(match[1].toLowerCase())) {
        return match[1].toLowerCase();
      }
    }
    const lines = String(row.innerText || "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    for (const line of lines) {
      const match = line.match(/@([a-z0-9_]{1,15})\b/i);
      if (match && !RESERVED_USERS.has(match[1].toLowerCase())) {
        return match[1].toLowerCase();
      }
    }
    return "";
  };

  const extractHref = (row) => {
    const direct = String(row.getAttribute("href") || "").trim();
    if (/\/messages\/[A-Za-z0-9_-]{3,80}\/?$/.test(direct)) return direct;
    const childAnchor = row.querySelector('a[href*="/messages/"]');
    if (childAnchor) {
      const href = String(childAnchor.getAttribute("href") || "").trim();
      if (/\/messages\/[A-Za-z0-9_-]{3,80}\/?$/.test(href)) return href;
    }
    if (typeof row.closest === "function") {
      const parentAnchor = row.closest('a[href*="/messages/"]');
      if (parentAnchor) {
        const href = String(parentAnchor.getAttribute("href") || "").trim();
        if (/\/messages\/[A-Za-z0-9_-]{3,80}\/?$/.test(href)) return href;
      }
    }
    const convId = String(row.getAttribute("data-conversation-id") || "").trim();
    if (/^[A-Za-z0-9_-]{3,80}$/.test(convId) && !RESERVED_DM_PATHS.has(convId.toLowerCase())) {
      return `/messages/${convId}`;
    }
    return "";
  };

  const extractPreview = (row, username) => {
    const lines = String(row.innerText || "")
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean);
    const filtered = lines.filter((line) => {
      if (line === "·" || line === "•") return false;
      if (line.toLowerCase() === `@${username}`) return false;
      if (/^\d+[smhdw]$/.test(line)) return false;
      return true;
    });
    if (filtered.length >= 2) return filtered[filtered.length - 1].slice(0, 300);
    return filtered[0] ? filtered[0].slice(0, 300) : "";
  };

  const byHref = new Map();
  const convNodes = /** @type {any[]} */ ([
    ...document.querySelectorAll('[data-testid="conversation"]'),
  ]);
  for (const row of convNodes) {
    if (!hasVisibleBox(row)) continue;
    if (typeof row.closest === "function" && row.closest("nav")) continue;
    const href = extractHref(row);
    if (!href) continue;
    const idMatch = href.match(/\/messages\/([A-Za-z0-9_-]{3,80})\/?$/);
    if (!idMatch || RESERVED_DM_PATHS.has(idMatch[1].toLowerCase())) continue;
    const username = extractHandle(row);
    if (!username) continue;
    if (!byHref.has(href)) {
      byHref.set(href, {
        href,
        username,
        preview: extractPreview(row, username),
      });
    }
  }

  const bodyText = String(document.body?.innerText || "");
  return {
    rows: [...byHref.values()],
    emptyInbox:
      /welcome\s+to\s+your\s+inbox|no\s+messages\s+yet|selamat\s+datang\s+di\s+kotak\s+masuk|belum\s+ada\s+pesan/i.test(
        bodyText,
      ),
    emptyRequests:
      /no\s+message\s+requests|you\s+don't\s+have\s+any\s+message\s+requests|tidak\s+ada\s+permintaan\s+pesan|belum\s+ada\s+permintaan\s+pesan/i.test(
        bodyText,
      ),
    pinRequired: state.pinRequired,
    challengeRequired: state.challengeRequired,
  };
}

function readHeaderDom() {
  const RESERVED = new Set([
    "account",
    "accounts",
    "bookmarks",
    "compose",
    "explore",
    "hashtag",
    "home",
    "i",
    "intent",
    "jobs",
    "lists",
    "login",
    "logout",
    "messages",
    "notifications",
    "privacy",
    "search",
    "settings",
    "share",
    "signup",
    "tos",
  ]);
  const extractProfileUser = (href) => {
    const raw = String(href || "").trim();
    if (!raw) return null;
    const rel = raw.match(/^\/([a-z0-9_]{1,15})\/?(?:[?#].*)?$/i);
    if (rel) {
      const candidate = rel[1].toLowerCase();
      return RESERVED.has(candidate) ? null : candidate;
    }
    try {
      const parsed = new URL(raw, "https://x.com");
      if (!/(^|\.)(x|twitter)\.com$/i.test(parsed.hostname)) return null;
      const abs = parsed.pathname.match(/^\/([a-z0-9_]{1,15})\/?$/i);
      if (!abs) return null;
      const candidate = abs[1].toLowerCase();
      return RESERVED.has(candidate) ? null : candidate;
    } catch (_error) {
      return null;
    }
  };

  const viewport = selectActiveDmViewport();
  const explicitHeader = document.querySelector('[data-testid="DMConversationHeader"]');
  const scopeNode = explicitHeader && hasVisibleBox(explicitHeader) ? explicitHeader : viewport;
  if (!scopeNode) return null;

  const viewportRect = viewport
    ? viewport.getBoundingClientRect()
    : scopeNode.getBoundingClientRect();
  const headerMaxBottom = viewportRect.top + 160;
  const paneLeft = viewportRect.left - 24;
  const paneRight = viewportRect.right + 24;

  const isExcluded = (el) =>
    Boolean(
      typeof el.closest === "function" &&
      (el.closest("nav") ||
        el.closest("aside") ||
        el.closest('[data-testid="conversation"]') ||
        el.closest('[data-testid="messageEntry"]')),
    );

  const inHeaderBand = (el) => {
    if (
      explicitHeader &&
      typeof explicitHeader.contains === "function" &&
      explicitHeader.contains(el)
    ) {
      return isVisibleInViewport(el);
    }
    if (!isVisibleInViewport(el)) return false;
    const r = el.getBoundingClientRect();
    return (
      r.top >= viewportRect.top - 12 &&
      r.bottom <= headerMaxBottom &&
      r.left >= paneLeft &&
      r.right <= paneRight
    );
  };

  const found = new Set();
  const links = /** @type {any[]} */ ([...document.querySelectorAll("a[href]")]);
  for (const link of links) {
    if (isExcluded(link) || !inHeaderBand(link)) continue;
    const user = extractProfileUser(link.getAttribute("href"));
    if (user) found.add(user);
  }

  const spans = /** @type {any[]} */ ([...scopeNode.querySelectorAll("span")]);
  for (const span of spans) {
    if (isExcluded(span) || !inHeaderBand(span)) continue;
    const text = String(span.innerText || span.textContent || "").trim();
    const match = text.match(/^@([a-z0-9_]{1,15})$/i);
    if (match && !RESERVED.has(match[1].toLowerCase())) {
      found.add(match[1].toLowerCase());
    }
  }

  return found.size === 1 ? [...found][0] : null;
}

function extractMessagesDom() {
  const RECEIPT_LINE_RE =
    /^(?:sent|seen|delivered|sending|terkirim|dilihat|dibaca|mengirim)(?:\s*[·•]\s*.*)?$/i;

  const viewport = selectActiveDmViewport();
  if (!viewport) return [];

  const alignmentFromStyle = (style) => {
    if (!style) return null;
    const display = String(style.display || "").toLowerCase();
    const isFlex = display === "flex" || display === "inline-flex";
    const alignSelf = String(style.alignSelf || "").toLowerCase();
    if (alignSelf === "flex-end" || alignSelf === "end") return "flex-end";
    if (alignSelf === "flex-start" || alignSelf === "start") return "flex-start";
    if (!isFlex) return null;
    const dir = String(style.flexDirection || "row").toLowerCase();
    if (dir === "row" || dir === "row-reverse") {
      const jc = String(style.justifyContent || "").toLowerCase();
      let mapped = null;
      if (jc === "flex-end" || jc === "end" || jc === "right") mapped = "flex-end";
      else if (jc === "flex-start" || jc === "start" || jc === "left") mapped = "flex-start";
      if (!mapped) return null;
      if (dir === "row-reverse") return mapped === "flex-end" ? "flex-start" : "flex-end";
      return mapped;
    }
    if (dir === "column" || dir === "column-reverse") {
      const ai = String(style.alignItems || "").toLowerCase();
      if (ai === "flex-end" || ai === "end") return "flex-end";
      if (ai === "flex-start" || ai === "start") return "flex-start";
    }
    return null;
  };

  const resolveEntryDirection = (entry) => {
    if (typeof getComputedStyle !== "function") return "unknown";
    const signals = new Set();

    let cur = entry;
    while (cur && cur !== viewport) {
      const sig = alignmentFromStyle(getComputedStyle(cur));
      if (sig) signals.add(sig);
      cur = cur.parentElement;
    }

    const directChildren = /** @type {any[]} */ ([...(entry.children || [])]);
    for (const child of directChildren) {
      if (!hasVisibleBox(child)) continue;
      const sig = alignmentFromStyle(getComputedStyle(child));
      if (sig) signals.add(sig);
    }

    if (signals.size === 1) return [...signals][0];
    return "unknown";
  };

  const extractEntryText = (entry) => {
    const tweetText = entry.querySelector('[data-testid="tweetText"]');
    if (tweetText && hasVisibleBox(tweetText)) {
      const txt = String(tweetText.innerText || tweetText.textContent || "").trim();
      if (txt) return txt.slice(0, 2000);
    }
    const raw = String(entry.innerText || entry.textContent || "").trim();
    if (raw) return raw.slice(0, 2000);
    if (entry.querySelector("img, video, audio")) return "[media]";
    return "";
  };

  const entries = /** @type {any[]} */ ([
    ...viewport.querySelectorAll('[data-testid="messageEntry"]'),
  ]).filter(hasVisibleBox);

  const leafEntries = entries.filter(
    (entry) => !entries.some((other) => other !== entry && entry.contains(other)),
  );

  const rawRows = [];
  for (const entry of leafEntries) {
    const rawText = extractEntryText(entry);
    if (!rawText) continue;
    const justify = resolveEntryDirection(entry);

    let text = rawText;
    if (justify === "flex-end" && text.includes("\n")) {
      const lines = text
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean);
      while (lines.length > 1 && RECEIPT_LINE_RE.test(lines[lines.length - 1])) {
        lines.pop();
      }
      text = lines.join("\n").trim();
    }

    const isReceiptOnly = RECEIPT_LINE_RE.test(text);
    rawRows.push({ text, justify, _receipt: isReceiptOnly });
  }

  // Strip standalone trailing delivery receipt entries ONLY after a verified outgoing message.
  let end = rawRows.length;
  while (end > 0 && rawRows[end - 1]._receipt) {
    end -= 1;
  }
  const hasTrailingReceipts = end < rawRows.length;
  const precededByOutgoing = end > 0 && rawRows[end - 1].justify === "flex-end";
  const finalRows = hasTrailingReceipts && precededByOutgoing ? rawRows.slice(0, end) : rawRows;

  return finalRows.map(({ text, justify }) => ({ text, justify }));
}

function scrollBottomDom() {
  const viewport = selectActiveDmViewport();
  if (!viewport) {
    return {
      foundViewport: false,
      scrollable: false,
      atBottom: false,
      wasAtBottom: false,
      moved: false,
      scrollRange: 0,
    };
  }

  const isScrollableY = (el) => {
    if (!hasVisibleBox(el)) return false;
    const sh = Number(el.scrollHeight) || 0;
    const ch = Number(el.clientHeight) || 0;
    if (sh <= ch + 4) return false;
    if (typeof getComputedStyle !== "function") return false;
    const style = getComputedStyle(el);
    if (!style) return false;
    const oy = String(style.overflowY || style.overflow || "").toLowerCase();
    return oy === "auto" || oy === "scroll" || oy === "overlay";
  };

  const vpRect = viewport.getBoundingClientRect();
  const minHeight = Math.min(200, (vpRect.height || 0) * 0.4);
  const inViewport = /** @type {any[]} */ ([viewport, ...viewport.querySelectorAll("*")]).filter(
    (el) => isScrollableY(el) && (Number(el.clientHeight) || 0) >= minHeight,
  );

  let target = null;
  if (inViewport.length > 0) {
    target = inViewport.reduce((best, candidate) => {
      const bestRange = (Number(best.scrollHeight) || 0) - (Number(best.clientHeight) || 0);
      const candRange =
        (Number(candidate.scrollHeight) || 0) - (Number(candidate.clientHeight) || 0);
      if (candRange !== bestRange) return candRange > bestRange ? candidate : best;
      return (Number(candidate.clientHeight) || 0) > (Number(best.clientHeight) || 0)
        ? candidate
        : best;
    });
  } else {
    let cur = viewport.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      if (isScrollableY(cur)) {
        target = cur;
        break;
      }
      cur = cur.parentElement;
    }
  }

  if (!target) {
    return {
      foundViewport: true,
      scrollable: false,
      atBottom: true,
      wasAtBottom: true,
      moved: false,
      scrollRange: 0,
    };
  }

  const style = typeof getComputedStyle === "function" ? getComputedStyle(target) : null;
  const display = style ? String(style.display || "").toLowerCase() : "";
  const isFlex = display === "flex" || display === "inline-flex";
  const isReverse = Boolean(
    isFlex && style && String(style.flexDirection || "").toLowerCase() === "column-reverse",
  );

  const sh = Number(target.scrollHeight) || 0;
  const ch = Number(target.clientHeight) || 0;
  const scrollRange = Math.max(0, sh - ch);
  const prevTop = Number(target.scrollTop) || 0;

  if (isReverse) {
    const wasAtBottom = Math.abs(prevTop) <= 2;
    target.scrollTop = 0;
    const newTop = Number(target.scrollTop) || 0;
    const atBottom = Math.abs(newTop) <= 2;
    return {
      foundViewport: true,
      scrollable: true,
      atBottom,
      wasAtBottom,
      moved: Math.abs(newTop - prevTop) > 2,
      scrollRange,
    };
  }

  const wasAtBottom = sh - prevTop - ch <= 2;
  target.scrollTop = sh;
  const newTop = Number(target.scrollTop) || 0;
  const atBottom = sh - newTop - ch <= 2;
  return {
    foundViewport: true,
    scrollable: true,
    atBottom,
    wasAtBottom,
    moved: Math.abs(newTop - prevTop) > 2,
    scrollRange,
  };
}

const X_DM_STATE_JS = serializeBrowserScript("X_DM_STATE", readDmStateDom);
const X_DM_INBOX_JS = serializeBrowserScript("X_DM_INBOX", readInboxDom, [
  hasVisibleBox,
  readDmStateDom,
]);
const X_DM_HEADER_JS = serializeBrowserScript("X_DM_HEADER", readHeaderDom, [
  hasVisibleBox,
  isVisibleInViewport,
  selectActiveDmViewport,
]);
const X_DM_MESSAGES_JS = serializeBrowserScript("X_DM_MESSAGES", extractMessagesDom, [
  hasVisibleBox,
  selectActiveDmViewport,
]);
const X_DM_SCROLL_BOTTOM_JS = serializeBrowserScript("X_DM_SCROLL_BOTTOM", scrollBottomDom, [
  hasVisibleBox,
  selectActiveDmViewport,
]);

module.exports = {
  X_DM_HEADER_JS,
  X_DM_INBOX_JS,
  X_DM_MESSAGES_JS,
  X_DM_SCROLL_BOTTOM_JS,
  X_DM_STATE_JS,
  extractMessagesDom,
  readDmStateDom,
  readHeaderDom,
  readInboxDom,
  scrollBottomDom,
};
