/* global document, window, getComputedStyle */

// Shared browser helpers for locating the active right-pane conversation grid.
// Never selects hidden grids, nav/aside/dialog grids, or the left inbox list
// grid. When a unique visible composer exists, requires a unique visible grid
// horizontally overlapping the composer rect (failing closed if ambiguous or
// none overlaps). Without a composer, excludes inbox-list grids (identified by
// thread-row anchors or inbox list semantics) and, when multiple non-inbox
// grids remain, resolves deterministically to the unique grid containing
// message cells/content; if neither or both qualify, throws
// THREADS_DM_GRID_AMBIGUOUS.

/** @param {any} el */
function hasVisibleBox(el) {
  if (!el || typeof el.getBoundingClientRect !== "function") return false;
  const r = el.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return false;
  if (typeof getComputedStyle === "function") {
    const style = getComputedStyle(el);
    if (
      style &&
      (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0)
    ) {
      return false;
    }
  }
  return true;
}

/** @param {any} el */
function isGridEligible(el) {
  if (!hasVisibleBox(el)) return false;
  if (
    typeof el.closest === "function" &&
    (el.closest("nav") ||
      el.closest("aside") ||
      el.closest('[role="dialog"]') ||
      el.closest('[role="alertdialog"]') ||
      el.closest('[aria-modal="true"]'))
  ) {
    return false;
  }
  const r = el.getBoundingClientRect();
  if (r.right <= 0 || r.bottom <= 0) return false;
  if (typeof window !== "undefined") {
    if (window.innerWidth > 0 && r.left >= window.innerWidth) return false;
    if (window.innerHeight > 0 && r.top >= window.innerHeight) return false;
  }
  return true;
}

/** @param {any} candidate */
function isInboxListGrid(candidate) {
  if (!candidate || typeof candidate.querySelectorAll !== "function") return false;
  for (const anchor of candidate.querySelectorAll('a[href*="/messages/t/"]')) {
    if (!hasVisibleBox(anchor)) continue;
    if (typeof anchor.closest === "function" && anchor.closest("nav")) continue;
    const lines = (anchor.innerText || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length >= 2 && lines[0] !== "Messages") return true;
  }
  const ariaLabel = String(
    typeof candidate.getAttribute === "function" ? candidate.getAttribute("aria-label") || "" : "",
  )
    .replace(/\s+/g, " ")
    .trim();
  if (
    /\b(?:thread\s+list|conversation\s+list|chat\s+list|inbox|message\s+requests|daftar\s+pesan|kotak\s+masuk)\b/i.test(
      ariaLabel,
    )
  ) {
    return true;
  }
  const testId = String(
    typeof candidate.getAttribute === "function" ? candidate.getAttribute("data-testid") || "" : "",
  );
  if (/inbox|thread[-_]?list|conversation[-_]?list/i.test(testId)) {
    return true;
  }
  for (const ctrl of candidate.querySelectorAll(
    '[role="tablist"], [role="listbox"], input[placeholder="Search"]',
  )) {
    if (hasVisibleBox(ctrl)) return true;
  }
  const hasConversationMarker = [
    ...candidate.querySelectorAll('a[href], button, [role="button"]'),
  ].some((el) => {
    if (!hasVisibleBox(el)) return false;
    const href = String(el.getAttribute("href") || "").trim();
    if (/^\/@[a-z0-9._]{1,30}\/?(?:[?#].*)?$/i.test(href)) return true;
    const label = String(el.innerText || el.textContent || el.getAttribute("aria-label") || "")
      .replace(/\s+/g, " ")
      .trim();
    return /^(?:accept|block|delete)$/i.test(label);
  });
  if (!hasConversationMarker) {
    for (const listEl of candidate.querySelectorAll('[role="list"]')) {
      if (hasVisibleBox(listEl)) return true;
    }
    const gridText = String(candidate.innerText || candidate.textContent || "")
      .replace(/\s+/g, " ")
      .trim();
    if (
      gridText.length <= 120 &&
      /(?:no\s+messages?\s+yet|no\s+message\s+requests?\s+yet|belum\s+ada\s+pesan|tidak\s+ada\s+permintaan\s+pesan)/i.test(
        gridText,
      )
    ) {
      return true;
    }
  }
  return false;
}

/** @param {any} candidate */
function hasMessageGridContent(candidate) {
  if (!candidate || typeof candidate.querySelectorAll !== "function") return false;
  for (const el of candidate.querySelectorAll("*")) {
    if (!hasVisibleBox(el)) continue;
    if (typeof el.closest === "function" && (el.closest("nav") || el.closest("aside"))) continue;
    const role = String(
      typeof el.getAttribute === "function" ? el.getAttribute("role") || "" : "",
    ).toLowerCase();
    if (role === "gridcell" || role === "row") {
      const txt = String(el.innerText || el.textContent || "").trim();
      if (txt || el.querySelector("img, video, audio")) return true;
    }
    if (el.tagName === "A") {
      const href = String(el.getAttribute("href") || "").trim();
      if (/^\/@[a-z0-9._]{1,30}\/?(?:[?#].*)?$/i.test(href)) return true;
    }
    if (el.tagName === "BUTTON" || role === "button") {
      const label = String(el.innerText || el.textContent || el.getAttribute("aria-label") || "")
        .replace(/\s+/g, " ")
        .trim();
      if (/^(?:accept|block|delete)$/i.test(label)) return true;
    }
    if (typeof getComputedStyle === "function") {
      const style = getComputedStyle(el);
      const display = String(style?.display || "").toLowerCase();
      const dir = String(style?.flexDirection || "row").toLowerCase();
      const justify = String(style?.justifyContent || "").toLowerCase();
      if (
        (display === "flex" || display === "inline-flex") &&
        (dir === "row" || dir === "row-reverse") &&
        (justify === "flex-start" || justify === "flex-end")
      ) {
        const txt = String(el.innerText || el.textContent || "").trim();
        if (txt || el.querySelector("img, video, audio")) return true;
      }
    }
  }
  return false;
}

function selectActiveGrid() {
  const composers = [
    ...document.querySelectorAll('div[contenteditable="true"][role="textbox"]'),
  ].filter(isGridEligible);
  if (composers.length > 1) {
    throw new Error("THREADS_DM_GRID_AMBIGUOUS");
  }
  const composer = composers[0] || null;
  const composerRect = composer ? composer.getBoundingClientRect() : null;
  const grids = [...document.querySelectorAll('[role="grid"]')].filter(
    (g) => isGridEligible(g) && !isInboxListGrid(g),
  );
  if (!grids.length) return { grid: null, composerRect };
  if (composerRect) {
    const overlapping = grids.filter((candidate) => {
      const r = candidate.getBoundingClientRect();
      return Math.min(r.right, composerRect.right) - Math.max(r.left, composerRect.left) > 0;
    });
    if (overlapping.length > 1) {
      throw new Error("THREADS_DM_GRID_AMBIGUOUS");
    }
    return { grid: overlapping[0] || null, composerRect };
  }
  if (grids.length === 1) return { grid: grids[0], composerRect: null };
  const messageGrids = grids.filter(hasMessageGridContent);
  if (messageGrids.length === 1) return { grid: messageGrids[0], composerRect: null };
  throw new Error("THREADS_DM_GRID_AMBIGUOUS");
}

const ACTIVE_GRID_DEPS = [
  hasVisibleBox,
  isGridEligible,
  isInboxListGrid,
  hasMessageGridContent,
  selectActiveGrid,
];
const THREADS_DM_ACTIVE_GRID_JS = ACTIVE_GRID_DEPS.map((fn) => fn.toString()).join("\n");

module.exports = {
  ACTIVE_GRID_DEPS,
  THREADS_DM_ACTIVE_GRID_JS,
  hasMessageGridContent,
  hasVisibleBox,
  isGridEligible,
  isInboxListGrid,
  selectActiveGrid,
};
