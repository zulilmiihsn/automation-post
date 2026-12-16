/* global getComputedStyle */
const { hasVisibleBox } = require("./activeGrid");

/** @param {string | null} href */
function isProfileHref(href) {
  const raw = String(href || "").trim();
  if (!raw) return false;
  if (/^\/@[a-z0-9._]{1,30}\/?(?:[?#].*)?$/i.test(raw)) return true;
  try {
    const parsed = new URL(raw, "https://www.threads.com");
    if (!/(^|\.)threads\.(com|net)$/i.test(parsed.hostname)) return false;
    return /^\/@[a-z0-9._]{1,30}\/?$/i.test(parsed.pathname);
  } catch (_e) {
    return false;
  }
}

/** @param {any} el */
function isUiChromeControl(el) {
  if (!el || typeof el.closest !== "function") return false;
  if (el.closest('button, [role="button"]')) return true;
  const anchor = el.closest("a[href]");
  if (anchor && isProfileHref(anchor.getAttribute("href"))) return true;
  return false;
}

/** @param {any} el @param {any} gridRect */
function isInTopBand(el, gridRect) {
  return el.getBoundingClientRect().top - gridRect.top < 140;
}

/** @param {any} el @param {string} text @param {any} gridRect */
function isHeaderChrome(el, text, gridRect) {
  const link = typeof el.closest === "function" ? el.closest("a[href]") : null;
  if (link && isProfileHref(link.getAttribute("href"))) return true;
  if (!isInTopBand(el, gridRect)) return false;
  const normalized = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (/^view\s+profile$/i.test(normalized)) return true;
  if (/^@[a-z0-9._]{1,30}$/i.test(normalized)) return true;
  return false;
}

/** @param {string} text */
function isTimestampOnly(text) {
  const normalized = String(text || "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:at|on|pada)\s+/i, "");
  if (!normalized || normalized.length > 56) return false;
  const patterns = [
    /^\d{1,2}:\d{2}(?:\s*[ap]m)?$/i,
    /^(?:today|yesterday|hari ini|kemarin|mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|sen(?:in)?|sel(?:asa)?|rab(?:u)?|kam(?:is)?|jum(?:at)?|sab(?:tu)?|min(?:ggu)?)(?:(?:[,\s·•-]+|\s+(?:at|pada)\s+)\d{1,2}:\d{2}(?:\s*[ap]m)?)?$/i,
    /^\d{1,4}[/-]\d{1,2}[/-]\d{1,4}(?:(?:[,\s·•-]+|\s+(?:at|pada)\s+)\d{1,2}:\d{2}(?:\s*[ap]m)?)?$/i,
    /^(?:just now|baru saja|\d+\s*(?:s|sec|secs|second|seconds|detik|m|min|mins|minute|minutes|menit|h|hr|hrs|hour|hours|jam|d|day|days|hari|w|wk|wks|week|weeks|minggu|mo|mos|month|months|bulan|y|yr|yrs|year|years|tahun)(?:\s+(?:ago|lalu))?)$/i,
    /^(?:jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch|et)?|apr(?:il)?|may|mei|jun(?:e|i)?|jul(?:y|i)?|aug(?:ust)?|agu(?:stus)?|sep(?:t(?:ember)?)?|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|des(?:ember)?)\s+\d{1,2}(?:,\s*\d{4})?(?:(?:[,\s·•-]+|\s+(?:at|pada)\s+)\d{1,2}:\d{2}(?:\s*[ap]m)?)?$/i,
    /^\d{1,2}\s+(?:jan(?:uary|uari)?|feb(?:ruary|ruari)?|mar(?:ch|et)?|apr(?:il)?|may|mei|jun(?:e|i)?|jul(?:y|i)?|aug(?:ust)?|agu(?:stus)?|sep(?:t(?:ember)?)?|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|des(?:ember)?)(?:\s+\d{4})?(?:(?:[,\s·•-]+|\s+(?:at|pada)\s+)\d{1,2}:\d{2}(?:\s*[ap]m)?)?$/i,
  ];
  return patterns.some((re) => re.test(normalized));
}

/** @param {string} text */
function isReadReceiptText(text) {
  const STATUS_RECEIPT_RE = /^(?:seen|delivered|read|dilihat|terkirim|dibaca)(?:\s+(.+))?$/i;
  const normalized = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized || normalized.length > 64) return false;
  const match = normalized.match(STATUS_RECEIPT_RE);
  if (!match) return false;
  const tail = (match[1] || "").trim();
  if (!tail) return true;
  return isTimestampOnly(tail);
}

/** @param {any} el */
function carrierDirection(el) {
  if (!el || typeof getComputedStyle !== "function") return null;
  const style = getComputedStyle(el);
  if (!style) return null;
  if (style.display !== "flex" && style.display !== "inline-flex") return null;
  const dir = style.flexDirection;
  if (dir !== "row" && dir !== "row-reverse") return null;
  const justify = style.justifyContent;
  if (justify !== "flex-end" && justify !== "flex-start") return null;
  // row-reverse flips main-start/main-end in LTR, so invert to visual left/right alignment.
  if (dir === "row-reverse") {
    return justify === "flex-end" ? "flex-start" : "flex-end";
  }
  return justify;
}

/** @param {any} el @param {any} grid */
function resolveCarrierJustify(el, grid) {
  const ownDir = carrierDirection(el);
  if (!ownDir) return "unknown";
  let cur = el.parentElement;
  while (cur && cur !== grid) {
    const ancDir = carrierDirection(cur);
    if (ancDir && ancDir !== ownDir) return "unknown";
    cur = cur.parentElement;
  }
  return ownDir;
}

/** @param {any} rootEl @param {any} gridRect */
function hasNonChromeText(rootEl, gridRect) {
  const check = (el) => {
    if (!hasVisibleBox(el) || isUiChromeControl(el)) return false;
    const nodes = el.childNodes && el.childNodes.length ? [...el.childNodes] : [];
    if (!nodes.length && !el.children.length) {
      const txt = (el.innerText || "").trim();
      return Boolean(txt && !isTimestampOnly(txt) && !isHeaderChrome(el, txt, gridRect));
    }
    for (const child of nodes) {
      if (child && child.nodeType === 3) {
        const txt = String(child.textContent || "").trim();
        if (txt && !isTimestampOnly(txt) && !isHeaderChrome(el, txt, gridRect)) return true;
      } else if (child && typeof child === "object" && child.tagName) {
        if (check(child)) return true;
      }
    }
    return false;
  };
  return check(rootEl);
}

/** @param {any} el @param {any} gridRect */
function hasMeaningfulDirectText(el, gridRect) {
  return Boolean(
    el &&
    [...(el.childNodes || [])].some((n) => {
      if (!n || n.nodeType !== 3) return false;
      const txt = String(n.textContent || "").trim();
      return Boolean(txt && !isTimestampOnly(txt) && !isHeaderChrome(el, txt, gridRect));
    }),
  );
}

/** @param {any} el @param {any} gridRect */
function directTextOf(el, gridRect) {
  const segments = [];
  let current = "";
  for (const node of el.childNodes || []) {
    if (node && node.nodeType === 3) {
      current += String(node.textContent || "");
    } else if (current) {
      segments.push(current);
      current = "";
    }
  }
  if (current) segments.push(current);
  return segments
    .join("\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !isTimestampOnly(line) && !isHeaderChrome(el, line, gridRect))
    .join("\n")
    .slice(0, 2000);
}

/** @param {string} text @param {any} el */
function stripEdgeTimestamps(text, el) {
  const hasTimestampChild = [...el.querySelectorAll("*")].some((child) =>
    isTimestampOnly((child.innerText || "").trim()),
  );
  if (!hasTimestampChild) return text;
  let out = text;
  const lead = out.match(/^\d{1,2}:\d{2}(?:\s*[ap]m)?\s+/i);
  if (lead && out.slice(lead[0].length).trim()) out = out.slice(lead[0].length).trim();
  const trail = out.match(/\s*\d{1,2}:\d{2}(?:\s*[ap]m)?\s*$/i);
  if (trail && out.slice(0, out.length - trail[0].length).trim()) {
    out = out.slice(0, out.length - trail[0].length).trim();
  }
  return out;
}

/** @param {any} el @param {any[] | null} [excludedEls] */
function cleanText(el, excludedEls = null) {
  const readText = (node) => {
    if (!node) return "";
    if (excludedEls && excludedEls.includes(node)) return "";
    if (node.nodeType === 3) return String(node.textContent || "");
    if (node.tagName === "BR") return "\n";
    if (excludedEls && excludedEls.some((ex) => node.contains(ex))) {
      const parts = [];
      for (const child of node.childNodes || []) {
        const chunk = readText(child);
        if (chunk) parts.push(chunk);
      }
      return parts.join("\n");
    }
    return String(node.innerText || "");
  };
  return stripEdgeTimestamps(
    readText(el)
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line && !isTimestampOnly(line))
      .join("\n"),
    el,
  ).slice(0, 2000);
}

/** @param {any} el @param {any} grid @param {any} gridRect */
function isExcludedMedia(el, grid, gridRect) {
  const PROFILE_AVATAR_RE = /\b(?:profile\s+(?:picture|photo|image)|avatar|foto\s+profil)\b/i;
  if (!el || typeof el.closest !== "function") return true;
  if (el.closest("button")) return true;
  const link = el.closest("a[href]");
  if (link && isProfileHref(link.getAttribute("href"))) return true;
  const ownMeta = [el.getAttribute("aria-label"), el.getAttribute("alt"), el.getAttribute("title")]
    .filter(Boolean)
    .join(" ");
  if (PROFILE_AVATAR_RE.test(ownMeta)) return true;
  const roleBtn = el.closest('[role="button"]');
  if (roleBtn) {
    const btnMeta = [roleBtn.getAttribute("aria-label"), roleBtn.getAttribute("title")]
      .filter(Boolean)
      .join(" ");
    if (PROFILE_AVATAR_RE.test(btnMeta)) return true;
  }
  if (el.tagName === "IMG" && isInTopBand(el, gridRect)) {
    const r = el.getBoundingClientRect();
    if (r.width <= 96 && r.height <= 96 && Math.abs(r.width - r.height) <= 8) return true;
    let cur = el.parentElement;
    while (cur && cur !== grid) {
      const cr = cur.getBoundingClientRect();
      if (cr.bottom - gridRect.top > 220) break;
      const hasHeaderLink = [...cur.querySelectorAll("a[href]")].some((a) =>
        isProfileHref(a.getAttribute("href")),
      );
      if (hasHeaderLink) return true;
      cur = cur.parentElement;
    }
  }
  return false;
}

// Read receipts render as standalone status text ("Seen", "Seen 2d ago",
// "Seen at 10:30 AM", "Delivered") on the outgoing/right side of the active
// grid and are stripped only when trailing immediately after an outgoing
// (flex-end) message. Incoming bubbles, left-aligned unknown rows, mid-thread
// outgoing replies, and multi-line messages remain intact.
/**
 * @param {any} el
 * @param {string} text
 * @param {string} justify
 * @param {any} grid
 * @param {any} gridRect
 * @param {{directTextOnly?: boolean, excludedEls?: any[] | null}} [options]
 */
function isStandaloneReadReceipt(
  el,
  text,
  justify,
  grid,
  gridRect,
  { directTextOnly = false, excludedEls = null } = {},
) {
  if (justify === "flex-start") return false;
  if (!isReadReceiptText(text)) return false;
  const gridMidX = gridRect.left + gridRect.width / 2;
  const rightReachMinX = gridRect.left + gridRect.width * 0.65;
  const leftBandLimitX = gridMidX - gridRect.width * 0.15;
  const isMeaningfulChild = (child) => {
    if (!hasVisibleBox(child) || isUiChromeControl(child)) return false;
    if (excludedEls && excludedEls.includes(child)) return false;
    const cTxt = cleanText(child, excludedEls);
    return Boolean(cTxt && !isTimestampOnly(cTxt) && !isHeaderChrome(child, cTxt, gridRect));
  };
  const isNodeAlignedRight = (
    node,
    { inheritedRightAlign = false, inspectChildren = true } = {},
  ) => {
    const r = node.getBoundingClientRect();
    if (r.right <= gridMidX) return false;
    const style = typeof getComputedStyle === "function" ? getComputedStyle(node) : null;
    const align = String(style?.textAlign || "").toLowerCase();
    const ownRightAlign = align === "right" || align === "end";
    const overridesRightAlign =
      align === "left" || align === "start" || align === "center" || align === "justify";
    const effectiveRightAlign = ownRightAlign || (inheritedRightAlign && !overridesRightAlign);
    const display = String(style?.display || "").toLowerCase();
    const isFlex = display === "flex" || display === "inline-flex";
    const flexDir = String(style?.flexDirection || "").toLowerCase();
    const alignItems = String(style?.alignItems || "").toLowerCase();
    const alignSelf = String(style?.alignSelf || "").toLowerCase();
    if (
      (alignSelf === "flex-start" || alignSelf === "start" || alignSelf === "center") &&
      r.left + r.width / 2 <= gridMidX
    ) {
      return false;
    }
    const isRowFlexEnd =
      (node === el && justify === "flex-end") || resolveCarrierJustify(node, grid) === "flex-end";
    const isColumnFlexEnd =
      isFlex &&
      (flexDir === "column" || flexDir === "column-reverse") &&
      (alignItems === "flex-end" || alignItems === "end");
    const childList = inspectChildren ? [...(node.children || [])].filter(isMeaningfulChild) : [];
    const selfBoxRight = () => {
      // Direct text / leaf width >= 50% of grid relies on explicit right alignment
      // rather than row center, since Windows scrollbars pull 743px rows slightly left.
      const hasSelfRightCss =
        effectiveRightAlign || isRowFlexEnd || (childList.length === 0 && isColumnFlexEnd);
      if (hasSelfRightCss) {
        return r.width < gridRect.width * 0.5
          ? r.left + r.width / 2 > gridMidX
          : r.right >= rightReachMinX;
      }
      if (r.width >= gridRect.width * 0.5) return false;
      return r.left + r.width / 2 > gridMidX && r.left >= leftBandLimitX;
    };
    if (!inspectChildren || childList.length === 0) {
      return selfBoxRight();
    }
    if (hasMeaningfulDirectText(node, gridRect) && !selfBoxRight()) {
      return false;
    }
    return childList.every((child) =>
      isNodeAlignedRight(child, {
        inheritedRightAlign: effectiveRightAlign,
        inspectChildren: true,
      }),
    );
  };
  return isNodeAlignedRight(el, { inspectChildren: !directTextOnly });
}

// Filters out the Threads DM conversation intro profile card rendered at the
// very top of a conversation pane above chat bubbles (display/username heading
// + bio summary containing "<N> followers" + "Follows you on Threads" /
// "Following on Threads since <YYYY>"). Strictly scoped to non-carrier unknown
// rows at the top before chat bubbles so real buyer/seller messages are never dropped.
/** @param {any[]} rows @param {any} grid @param {any} gridRect @param {any[]} carriers */
function stripProfileIntroRows(rows, grid, gridRect, carriers) {
  if (!rows.length) return rows;
  const INTRO_FOLLOWERS_RE = /\b\d[\d.,kKmMbB]*\s+(?:followers?|pengikut)\b/i;
  const INTRO_THREADS_META_RE =
    /\b(?:following\s+on\s+threads|follows\s+you\s+on\s+threads|on\s+threads\s+since|joined\s+threads|di\s+threads\s+sejak|mengikuti\s+anda\s+di\s+threads|bergabung\s+(?:di|dengan)\s+threads)\b/i;
  const hasProfileIntroSignal = (container) => {
    if (!container || typeof container.querySelectorAll !== "function") return false;
    for (const a of container.querySelectorAll("a[href]")) {
      if (isProfileHref(a.getAttribute("href"))) return true;
    }
    for (const el of container.querySelectorAll('button, [role="button"], a, span, div')) {
      const txt = String(el.innerText || "")
        .replace(/\s+/g, " ")
        .trim();
      if (/^view\s+profile$/i.test(txt)) return true;
    }
    if (typeof container.querySelector === "function" && container.querySelector("img")) {
      return true;
    }
    return false;
  };
  const hasStrongProfileSignal = (container) => {
    if (!container || typeof container.querySelectorAll !== "function") return false;
    for (const a of container.querySelectorAll("a[href]")) {
      if (isProfileHref(a.getAttribute("href"))) return true;
    }
    for (const el of container.querySelectorAll('button, [role="button"], a, span, div')) {
      const txt = String(el.innerText || "")
        .replace(/\s+/g, " ")
        .trim();
      if (/^view\s+profile$/i.test(txt)) return true;
    }
    return false;
  };
  const isInsideProfileCardAncestor = (el, maxRowIndex, signalFn = hasProfileIntroSignal) => {
    if (!el) return false;
    let cur = el.parentElement;
    while (cur && cur !== grid) {
      if (carriers.some((c) => cur.contains(c))) return false;
      if (rows.some((r, idx) => idx > maxRowIndex && r._el && cur.contains(r._el))) {
        return false;
      }
      if (signalFn(cur)) return true;
      cur = cur.parentElement;
    }
    return false;
  };
  const isStandaloneHeadingText = (text) => {
    const trimmed = String(text || "").trim();
    if (!trimmed || trimmed.includes("\n") || trimmed.length > 60) return false;
    if (/[?!]/.test(trimmed)) return false;
    return true;
  };

  const firstCarrierIdx = rows.findIndex(
    (r) => r.justify === "flex-start" || r.justify === "flex-end",
  );
  const searchLimit =
    firstCarrierIdx === -1 ? Math.min(rows.length, 6) : Math.min(firstCarrierIdx, 6);
  if (searchLimit === 0) return rows;

  const dropIndices = new Set();
  for (let i = 0; i < searchLimit; i += 1) {
    const row = rows[i];
    if (row.justify !== "unknown") continue;
    const text = String(row.text || "");
    // Header-card rows (username/bio) inside a container that also holds a
    // profile link or "View profile" action, before the first bubble, are
    // conversation chrome — not messages — even without followers/meta text.
    if (isInsideProfileCardAncestor(row._el, i, hasStrongProfileSignal)) {
      dropIndices.add(i);
      continue;
    }
    const hasFollowers = INTRO_FOLLOWERS_RE.test(text);
    const hasThreadsMeta = INTRO_THREADS_META_RE.test(text);
    if (hasFollowers && hasThreadsMeta) {
      dropIndices.add(i);
      continue;
    }
    if (hasThreadsMeta) {
      const prevIsFollowers =
        i > 0 &&
        rows[i - 1].justify === "unknown" &&
        INTRO_FOLLOWERS_RE.test(String(rows[i - 1].text || ""));
      const nextIsFollowers =
        i + 1 < searchLimit &&
        rows[i + 1].justify === "unknown" &&
        INTRO_FOLLOWERS_RE.test(String(rows[i + 1].text || ""));
      if (prevIsFollowers || nextIsFollowers || isInsideProfileCardAncestor(row._el, i)) {
        dropIndices.add(i);
        if (prevIsFollowers) dropIndices.add(i - 1);
        if (nextIsFollowers) dropIndices.add(i + 1);
      }
    }
  }
  if (dropIndices.size === 0) return rows;

  let firstBioIdx = rows.length;
  let lastBioIdx = -1;
  for (const idx of dropIndices) {
    if (idx < firstBioIdx) firstBioIdx = idx;
    if (idx > lastBioIdx) lastBioIdx = idx;
  }

  const bioEl = rows[firstBioIdx]._el;
  if (bioEl) {
    let introContainer = null;
    let cur = bioEl.parentElement;
    while (cur && cur !== grid) {
      if (carriers.some((c) => cur.contains(c))) break;
      if (rows.some((r, idx) => idx > lastBioIdx && r._el && cur.contains(r._el))) break;
      const cr =
        typeof cur.getBoundingClientRect === "function" ? cur.getBoundingClientRect() : null;
      const nearTop = !cr || cr.top - gridRect.top < 240;
      if (hasProfileIntroSignal(cur) || nearTop) {
        introContainer = cur;
      }
      cur = cur.parentElement;
    }
    if (introContainer) {
      for (let i = 0; i < firstBioIdx; i += 1) {
        if (rows[i].justify === "unknown" && rows[i]._el && introContainer.contains(rows[i]._el)) {
          dropIndices.add(i);
        }
      }
    }
  }

  const bioRect =
    bioEl && typeof bioEl.getBoundingClientRect === "function"
      ? bioEl.getBoundingClientRect()
      : null;
  let anchorRect = bioRect;
  for (let i = firstBioIdx - 1; i >= Math.max(0, firstBioIdx - 2); i -= 1) {
    if (dropIndices.has(i)) {
      const el = rows[i]._el;
      if (el && typeof el.getBoundingClientRect === "function") {
        anchorRect = el.getBoundingClientRect();
      }
      continue;
    }
    const cand = rows[i];
    if (cand.justify !== "unknown" || !isStandaloneHeadingText(cand.text)) break;
    const candRect =
      cand._el && typeof cand._el.getBoundingClientRect === "function"
        ? cand._el.getBoundingClientRect()
        : null;
    if (
      candRect &&
      anchorRect &&
      (candRect.top - gridRect.top >= 320 || anchorRect.top - candRect.bottom >= 120)
    ) {
      break;
    }
    dropIndices.add(i);
    anchorRect = candRect || anchorRect;
  }

  return rows.filter((_row, idx) => !dropIndices.has(idx));
}

const MESSAGE_HELPER_DEPS = [
  isProfileHref,
  isUiChromeControl,
  isInTopBand,
  isHeaderChrome,
  isTimestampOnly,
  isReadReceiptText,
  carrierDirection,
  resolveCarrierJustify,
  hasNonChromeText,
  hasMeaningfulDirectText,
  directTextOf,
  stripEdgeTimestamps,
  cleanText,
  isExcludedMedia,
  isStandaloneReadReceipt,
  stripProfileIntroRows,
];

module.exports = {
  MESSAGE_HELPER_DEPS,
  carrierDirection,
  cleanText,
  directTextOf,
  hasMeaningfulDirectText,
  hasNonChromeText,
  isExcludedMedia,
  isHeaderChrome,
  isInTopBand,
  isProfileHref,
  isReadReceiptText,
  isStandaloneReadReceipt,
  isTimestampOnly,
  isUiChromeControl,
  resolveCarrierJustify,
  stripEdgeTimestamps,
  stripProfileIntroRows,
};
