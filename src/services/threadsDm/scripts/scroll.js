/* global document, getComputedStyle */
const { ACTIVE_GRID_DEPS, hasVisibleBox, selectActiveGrid } = require("./activeGrid");
const { serializeBrowserScript } = require("./serialize");

// Long threads virtualize: newest bubbles render only near the bottom, so
// reads locate the real scrollable container (descendant of active grid, or
// grid/ancestors with overflow-y auto|scroll|overlay and real scroll range,
// never overflow:hidden/visible), scroll to bottom respecting column-reverse,
// and report whether the pane is actually at bottom.
function scrollBottomDom() {
  const { grid } = selectActiveGrid();
  if (!grid) {
    return {
      foundGrid: false,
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
  const gridRect = grid.getBoundingClientRect();
  const minHeight = Math.min(200, (gridRect.height || 0) * 0.4);
  const inGrid = /** @type {any[]} */ ([grid, ...grid.querySelectorAll("*")]).filter(
    (el) => isScrollableY(el) && (Number(el.clientHeight) || 0) >= minHeight,
  );
  let target = null;
  if (inGrid.length > 0) {
    target = inGrid.reduce((best, candidate) => {
      const bestRange = (Number(best.scrollHeight) || 0) - (Number(best.clientHeight) || 0);
      const candRange =
        (Number(candidate.scrollHeight) || 0) - (Number(candidate.clientHeight) || 0);
      if (candRange !== bestRange) return candRange > bestRange ? candidate : best;
      return (Number(candidate.clientHeight) || 0) > (Number(best.clientHeight) || 0)
        ? candidate
        : best;
    });
  } else {
    let cur = grid.parentElement;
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
      foundGrid: true,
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
      foundGrid: true,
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
    foundGrid: true,
    scrollable: true,
    atBottom,
    wasAtBottom,
    moved: Math.abs(newTop - prevTop) > 2,
    scrollRange,
  };
}

const THREADS_DM_SCROLL_BOTTOM_JS = serializeBrowserScript(
  "THREADS_DM_SCROLL_BOTTOM",
  scrollBottomDom,
  ACTIVE_GRID_DEPS,
);

module.exports = {
  THREADS_DM_SCROLL_BOTTOM_JS,
  scrollBottomDom,
};
