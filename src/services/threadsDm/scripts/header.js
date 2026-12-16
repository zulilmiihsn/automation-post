/* global document, window */
const {
  ACTIVE_GRID_DEPS,
  hasVisibleBox,
  isGridEligible,
  selectActiveGrid,
} = require("./activeGrid");
const { serializeBrowserScript } = require("./serialize");

// Shared browser helpers for conversation top-header identity discovery.
// On real Threads web (live-probed), the conversation header lives inside the
// active right-pane [role="grid"] top band. Discovery scopes by grid-relative
// top-band bounds within the active pane while structurally excluding nav,
// aside, and inbox /messages/t/ anchors, requiring all matching /@username
// profile links to agree on a single username.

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

/** @param {string | null} href */
function extractProfileUsername(href) {
  const raw = String(href || "").trim();
  if (!raw) return null;
  const rel = raw.match(/^\/@([a-z0-9._]{1,30})\/?(?:[?#].*)?$/i);
  if (rel) return rel[1].toLowerCase();
  try {
    const parsed = new URL(raw, "https://www.threads.com");
    if (!/(^|\.)threads\.(com|net)$/i.test(parsed.hostname)) return null;
    const abs = parsed.pathname.match(/^\/@([a-z0-9._]{1,30})\/?$/i);
    return abs ? abs[1].toLowerCase() : null;
  } catch (_e) {
    return null;
  }
}

function findConversationPane() {
  const { grid, composerRect } = selectActiveGrid();
  const gridRect = grid ? grid.getBoundingClientRect() : null;
  if (!gridRect && !composerRect) return null;
  let paneLeft = gridRect ? gridRect.left - 24 : Math.max(0, composerRect.left - 80);
  let paneRight = gridRect ? gridRect.right + 24 : composerRect.right + 80;
  if (!gridRect && composerRect) {
    for (const anchor of document.querySelectorAll('a[href*="/messages/t/"]')) {
      if (
        !isVisibleInViewport(anchor) ||
        (typeof anchor.closest === "function" && anchor.closest("nav"))
      ) {
        continue;
      }
      const r = anchor.getBoundingClientRect();
      if (r.right <= composerRect.left + 8 && r.right - 4 > paneLeft) {
        paneLeft = r.right - 4;
      }
    }
  }
  const headerMaxTop = gridRect ? gridRect.top + 140 : 140;
  const headerMaxBottom = gridRect ? gridRect.top + 180 : 180;
  return { grid, gridRect, composerRect, paneLeft, paneRight, headerMaxTop, headerMaxBottom };
}

/** @param {any} pane */
function readHeaderUsername(pane) {
  if (!pane) return null;
  const found = new Set();
  for (const link of document.querySelectorAll("a[href]")) {
    if (!isVisibleInViewport(link)) continue;
    // The conversation header lives inside the active right-pane grid on
    // real Threads web (live-probed), so grid-relative pane bounds below
    // scope the search while nav/aside/inbox anchors are excluded structurally.
    if (
      typeof link.closest === "function" &&
      (link.closest("nav") || link.closest("aside") || link.closest('a[href*="/messages/t/"]'))
    ) {
      continue;
    }
    const user = extractProfileUsername(link.getAttribute("href"));
    if (!user) continue;
    const r = link.getBoundingClientRect();
    if (r.top < 0 || r.top >= pane.headerMaxTop || r.bottom > pane.headerMaxBottom) continue;
    if (r.left < pane.paneLeft || r.right > pane.paneRight) continue;
    found.add(user);
  }
  return found.size === 1 ? [...found][0] : null;
}

const HEADER_FINDER_DEPS = [
  ...ACTIVE_GRID_DEPS,
  isVisibleInViewport,
  extractProfileUsername,
  findConversationPane,
  readHeaderUsername,
];

function readHeaderDom() {
  return readHeaderUsername(findConversationPane());
}

// Scoped message-request Accept finder: matches only visible buttons named
// "Accept" that are DOM descendants of the active conversation [role="grid"]
// element OR share a pane-scoped ancestor container (depth < 12) with visible
// Block/Delete buttons in that pane. Coordinate overlap alone is insufficient;
// overlays, modals, dialogs, navigation, sidebars, and cookie banners are ignored.

/** @param {any} el */
function buttonLabel(el) {
  const text = String(el.innerText || el.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
  if (text) return text;
  return String(el.getAttribute("aria-label") || "")
    .replace(/\s+/g, " ")
    .trim();
}

/** @param {any} el */
function isExcludedAcceptContainer(el) {
  return Boolean(
    typeof el.closest === "function" &&
    (el.closest("nav") ||
      el.closest("aside") ||
      el.closest('[role="dialog"]') ||
      el.closest('[role="alertdialog"]') ||
      el.closest('[aria-modal="true"]') ||
      el.closest('a[href*="/messages/t/"]')),
  );
}

function findScopedAcceptButtons() {
  const pane = findConversationPane();
  if (!pane || !pane.grid || !pane.gridRect) return [];
  const inPaneX = (r) => r.left >= pane.paneLeft && r.right <= pane.paneRight;
  const isInActiveGrid = (el) =>
    Boolean(typeof pane.grid.contains === "function" && pane.grid.contains(el));
  const isPeerActionButton = (btn) => {
    if (!isVisibleInViewport(btn) || isExcludedAcceptContainer(btn)) return false;
    if (!/^(?:block|delete)$/i.test(buttonLabel(btn))) return false;
    const r = btn.getBoundingClientRect();
    return inPaneX(r) && r.top >= pane.gridRect.top;
  };
  const sharesPaneActionContainer = (el) => {
    const r = el.getBoundingClientRect();
    if (!inPaneX(r) || r.top < pane.gridRect.top) return false;
    let cur = el.parentElement;
    let depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 12) {
      if (isExcludedAcceptContainer(cur)) return false;
      if (cur === pane.grid || (typeof cur.contains === "function" && cur.contains(pane.grid))) {
        break;
      }
      const cr = cur.getBoundingClientRect();
      if (cr.width > 0 && cr.height > 0 && !inPaneX(cr)) break;
      const hasPeer = [...cur.querySelectorAll('button, [role="button"]')].some(
        (btn) => btn !== el && isPeerActionButton(btn),
      );
      if (hasPeer) return true;
      cur = cur.parentElement;
      depth += 1;
    }
    return false;
  };
  const raw = /** @type {any[]} */ ([
    ...document.querySelectorAll('button, [role="button"]'),
  ]).filter((el) => {
    if (!isVisibleInViewport(el) || isExcludedAcceptContainer(el)) return false;
    if (!/^accept$/i.test(buttonLabel(el))) return false;
    return isInActiveGrid(el) || sharesPaneActionContainer(el);
  });
  return raw.filter((el) => !raw.some((other) => other !== el && el.contains(other)));
}

const ACCEPT_FINDER_DEPS = [
  ...HEADER_FINDER_DEPS,
  buttonLabel,
  isExcludedAcceptContainer,
  findScopedAcceptButtons,
];

function countAcceptButtonsDom() {
  return findScopedAcceptButtons().length;
}

function clickAcceptButtonDom() {
  const matches = findScopedAcceptButtons();
  if (matches.length !== 1) return false;
  matches[0].click();
  return true;
}

/** @param {string} wanted */
function verifyRecipientDom(wanted) {
  const pane = findConversationPane();
  const chips = [];
  for (const el of document.querySelectorAll("[aria-label]")) {
    if (!isVisibleInViewport(el)) continue;
    if (
      typeof el.closest === "function" &&
      (el.closest("nav") || el.closest("aside") || el.closest('[role="grid"]'))
    ) {
      continue;
    }
    const label = (el.getAttribute("aria-label") || "").trim();
    const match = label.match(/^remove\s+@?(.+)$/i);
    if (!match) continue;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.top >= 200) continue;
    if (pane) {
      if (r.left < pane.paneLeft || r.right > pane.paneRight) continue;
      if (pane.composerRect && pane.composerRect.top > 200 && r.bottom > pane.composerRect.top) {
        continue;
      }
    }
    chips.push(match[1].trim().toLowerCase());
  }
  if (chips.length > 0) {
    if (chips.length !== 1 || chips[0] !== wanted) return false;
    const headerUser = readHeaderUsername(pane);
    if (headerUser && headerUser !== wanted) return false;
    return true;
  }
  return readHeaderUsername(pane) === wanted;
}

function findRecipientSearchInputDom() {
  const allInputs = /** @type {any[]} */ ([
    ...document.querySelectorAll('input[placeholder="Search"]'),
  ]);
  const isExcluded = (el) =>
    Boolean(
      typeof el.closest === "function" &&
      (el.closest("nav") ||
        el.closest("aside") ||
        el.closest('[role="dialog"]') ||
        el.closest('[role="alertdialog"]') ||
        el.closest('[aria-modal="true"]') ||
        el.closest('a[href*="/messages/t/"]')),
    );
  const isEligibleInput = (input) =>
    Boolean(
      isVisibleInViewport(input) &&
      !isExcluded(input) &&
      !(typeof input.closest === "function" && input.closest('[role="grid"]')),
    );
  const isToLabelText = (value) =>
    /^(?:to|kepada)\s*:?$/i.test(
      String(value || "")
        .replace(/\s+/g, " ")
        .trim(),
    );
  const isInboxHeadingText = (value) =>
    /^(?:messages|pesan|requests|permintaan)$/i.test(
      String(value || "")
        .replace(/\s+/g, " ")
        .trim(),
    );
  const hasInboxSidebarMarker = (container) => {
    if (!container || typeof container.querySelectorAll !== "function") return false;
    for (const node of container.querySelectorAll("nav, aside")) {
      if (hasVisibleBox(node)) return true;
    }
    for (const grid of container.querySelectorAll('[role="grid"]')) {
      if (isGridEligible(grid)) return true;
    }
    for (const anchor of container.querySelectorAll('a[href*="/messages/t/"]')) {
      if (
        isVisibleInViewport(anchor) &&
        !(typeof anchor.closest === "function" && anchor.closest("nav"))
      ) {
        return true;
      }
    }
    for (const el of container.querySelectorAll("*")) {
      if (!isVisibleInViewport(el) || isExcluded(el) || el.children.length > 0) continue;
      if (isInboxHeadingText(el.innerText || el.textContent)) return true;
    }
    return false;
  };
  const hasDirectToText = (el) => {
    for (const node of el.childNodes || []) {
      if (node && node.nodeType === 3 && isToLabelText(node.textContent)) return true;
    }
    return false;
  };

  const matchedIndexes = new Set();
  for (let idx = 0; idx < allInputs.length; idx += 1) {
    const input = allInputs[idx];
    if (!isEligibleInput(input)) continue;
    const aria = String(input.getAttribute("aria-label") || "").trim();
    if (/^(?:to|kepada)\b/i.test(aria)) {
      matchedIndexes.add(idx);
      continue;
    }
    const id = String(input.getAttribute("id") || "").trim();
    if (id) {
      for (const lblNode of document.querySelectorAll("label[for]")) {
        const lbl = /** @type {any} */ (lblNode);
        if (
          lbl.getAttribute("for") === id &&
          isVisibleInViewport(lbl) &&
          !isExcluded(lbl) &&
          isToLabelText(lbl.innerText || lbl.textContent)
        ) {
          matchedIndexes.add(idx);
          break;
        }
      }
    }
  }

  for (const elNode of document.querySelectorAll("*")) {
    const el = /** @type {any} */ (elNode);
    if (!isVisibleInViewport(el) || isExcluded(el)) continue;
    if (typeof el.closest === "function" && el.closest('[role="grid"]')) continue;
    const isLabel =
      (el.children.length === 0 && isToLabelText(el.innerText || el.textContent)) ||
      hasDirectToText(el) ||
      isToLabelText(el.getAttribute("aria-label"));
    if (!isLabel) continue;
    let cur = el;
    let depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth <= 10) {
      if (isExcluded(cur) || hasInboxSidebarMarker(cur)) break;
      const scopedIndexes = [];
      for (let idx = 0; idx < allInputs.length; idx += 1) {
        const input = allInputs[idx];
        if (isEligibleInput(input) && typeof cur.contains === "function" && cur.contains(input)) {
          scopedIndexes.push(idx);
        }
      }
      if (scopedIndexes.length > 0) {
        for (const idx of scopedIndexes) matchedIndexes.add(idx);
        break;
      }
      cur = cur.parentElement;
      depth += 1;
    }
  }

  if (matchedIndexes.size === 1) {
    return { count: 1, index: [...matchedIndexes][0] };
  }
  return { count: matchedIndexes.size, index: -1 };
}

const THREADS_DM_HEADER_JS = serializeBrowserScript(
  "THREADS_DM_HEADER",
  readHeaderDom,
  HEADER_FINDER_DEPS,
);

const THREADS_DM_FIND_TO_SEARCH_INPUT_JS = serializeBrowserScript(
  "THREADS_DM_FIND_TO_SEARCH_INPUT",
  findRecipientSearchInputDom,
  [...ACTIVE_GRID_DEPS, isVisibleInViewport],
);

const THREADS_DM_FIND_ACCEPT_JS = serializeBrowserScript(
  "THREADS_DM_ACCEPT_COUNT",
  countAcceptButtonsDom,
  ACCEPT_FINDER_DEPS,
);

const THREADS_DM_CLICK_ACCEPT_JS = serializeBrowserScript(
  "THREADS_DM_ACCEPT_CLICK",
  clickAcceptButtonDom,
  ACCEPT_FINDER_DEPS,
);

function buildRecipientVerifierScript(expected) {
  return serializeBrowserScript("THREADS_DM_RECIPIENT", verifyRecipientDom, HEADER_FINDER_DEPS, [
    expected,
  ]);
}

module.exports = {
  THREADS_DM_CLICK_ACCEPT_JS,
  THREADS_DM_FIND_ACCEPT_JS,
  THREADS_DM_FIND_TO_SEARCH_INPUT_JS,
  THREADS_DM_HEADER_JS,
  buildRecipientVerifierScript,
};
