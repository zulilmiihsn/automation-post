/* global document, window, getComputedStyle */

// Shared browser helpers for locating the active right-pane conversation grid.
// Never selects hidden grids, nav/aside/dialog grids, or the left inbox list
// grid. When a unique visible composer exists, requires a unique visible grid
// horizontally overlapping the composer rect (failing closed if ambiguous or
// none overlaps). Without a composer, requires a single unique eligible grid
// (throws THREADS_DM_GRID_AMBIGUOUS instead of guessing rightmost).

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
  throw new Error("THREADS_DM_GRID_AMBIGUOUS");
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
