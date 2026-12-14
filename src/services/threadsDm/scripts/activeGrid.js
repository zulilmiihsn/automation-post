/* global document, window, getComputedStyle */

// Shared browser helpers for locating the active right-pane conversation grid.
// Never selects hidden grids, nav/aside/dialog grids, or the left inbox list
// grid. When a visible composer exists, prefers the visible grid with the
// largest horizontal overlap with the composer rect (failing closed if none
// overlaps). Without a composer (e.g. pending message request), uses the single
// eligible grid or the rightmost grid in split-pane layouts.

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
  return false;
}

function selectActiveGrid() {
  const composers = [
    ...document.querySelectorAll('div[contenteditable="true"][role="textbox"]'),
  ].filter(isGridEligible);
  const composer = composers[0] || null;
  const composerRect = composer ? composer.getBoundingClientRect() : null;
  const grids = [...document.querySelectorAll('[role="grid"]')].filter(
    (g) => isGridEligible(g) && !isInboxListGrid(g),
  );
  if (!grids.length) return { grid: null, composerRect };
  if (composerRect) {
    let bestGrid = null;
    let bestOverlap = 0;
    for (const candidate of grids) {
      const r = candidate.getBoundingClientRect();
      const overlap = Math.min(r.right, composerRect.right) - Math.max(r.left, composerRect.left);
      if (overlap > bestOverlap) {
        bestOverlap = overlap;
        bestGrid = candidate;
      }
    }
    return { grid: bestGrid, composerRect };
  }
  if (grids.length === 1) return { grid: grids[0], composerRect: null };
  const rightmost = grids.reduce((best, candidate) =>
    candidate.getBoundingClientRect().left > best.getBoundingClientRect().left ? candidate : best,
  );
  return { grid: rightmost, composerRect: null };
}

const ACTIVE_GRID_DEPS = [hasVisibleBox, isGridEligible, isInboxListGrid, selectActiveGrid];
const THREADS_DM_ACTIVE_GRID_JS = ACTIVE_GRID_DEPS.map((fn) => fn.toString()).join("\n");

module.exports = {
  ACTIVE_GRID_DEPS,
  THREADS_DM_ACTIVE_GRID_JS,
  hasVisibleBox,
  isGridEligible,
  isInboxListGrid,
  selectActiveGrid,
};
