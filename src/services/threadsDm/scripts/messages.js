const { ACTIVE_GRID_DEPS, hasVisibleBox, selectActiveGrid } = require("./activeGrid");
const {
  MESSAGE_HELPER_DEPS,
  carrierDirection,
  cleanText,
  directTextOf,
  hasMeaningfulDirectText,
  hasNonChromeText,
  isExcludedMedia,
  isHeaderChrome,
  isStandaloneReadReceipt,
  isTimestampOnly,
  isUiChromeControl,
  resolveCarrierJustify,
  stripProfileIntroRows,
} = require("./messageHelpers");
const { serializeBrowserScript } = require("./serialize");

// Direction comes strictly from horizontal flex carriers (display flex or
// inline-flex with flexDirection row or row-reverse). Column-direction flex
// containers never create or override direction evidence. Any disagreement
// between a bubble's deepest carrier and an ancestor horizontal carrier inside
// the grid fails closed as 'unknown'. Non-profile <a> links inside message
// bubbles (URL-only messages and shared post cards) count as message text, and
// containers with direct text alongside a nested horizontal-flex child keep
// their direct text as its own row. Text blocks outside carriers and media-only
// bubbles (including clickable <div role="button"> or non-profile <a> media
// wrappers, excluding profile-header avatars) are retained as 'unknown' so
// callers never silently drop the newest message. Only confirmed chrome
// (profile header links/avatars, top-band View profile or standalone @handle,
// top conversation intro profile card, timestamps, and button/[role=button]
// text controls) is excluded.
function extractMessagesDom() {
  const { grid } = selectActiveGrid();
  if (!grid) throw new Error("THREADS_DM_GRID_MISSING");
  const gridRect = grid.getBoundingClientRect();
  const visible = hasVisibleBox;
  const INLINE_TAGS = new Set([
    "A",
    "ABBR",
    "B",
    "BDI",
    "BDO",
    "BR",
    "CITE",
    "CODE",
    "DATA",
    "DFN",
    "EM",
    "I",
    "KBD",
    "MARK",
    "Q",
    "S",
    "SAMP",
    "SMALL",
    "SPAN",
    "STRONG",
    "SUB",
    "SUP",
    "TIME",
    "U",
    "VAR",
    "WBR",
  ]);
  const MEDIA_TAGS = new Set(["IMG", "VIDEO", "AUDIO"]);

  const all = /** @type {any[]} */ ([...grid.querySelectorAll("*")]);
  const order = new Map(all.map((el, i) => [el, i]));
  const flexEls = all.filter((el) => {
    if (!visible(el) || isUiChromeControl(el)) return false;
    if (!carrierDirection(el)) return false;
    const text = (el.innerText || "").trim();
    if (!text || isTimestampOnly(text) || isHeaderChrome(el, text, gridRect)) return false;
    return hasNonChromeText(el, gridRect);
  });

  // Identify standalone flex-end read-receipt nodes BEFORE computing carriers
  // so a nested receipt inside an outgoing wrapper never steals carrier status
  // and demotes the real message bubble to 'unknown'.
  const receiptFlexEls = flexEls.filter((el) => {
    const txt = cleanText(el);
    return Boolean(
      txt && isStandaloneReadReceipt(el, txt, resolveCarrierJustify(el, grid), grid, gridRect),
    );
  });
  const messageFlexEls = flexEls.filter((el) => !receiptFlexEls.includes(el));
  const carriers = messageFlexEls.filter(
    (el) => !messageFlexEls.some((o) => o !== el && el.contains(o)),
  );

  const rows = [];
  for (const el of carriers) {
    const text = cleanText(el, receiptFlexEls);
    if (!text) continue;
    const justify = resolveCarrierJustify(el, grid);
    rows.push({
      text,
      justify,
      _receipt: isStandaloneReadReceipt(el, text, justify, grid, gridRect, {
        excludedEls: receiptFlexEls,
      }),
      _o: order.get(el),
      _el: el,
    });
  }
  const leafReceiptFlexEls = receiptFlexEls.filter(
    (el) => !receiptFlexEls.some((o) => o !== el && el.contains(o)),
  );
  for (const el of leafReceiptFlexEls) {
    const text = cleanText(el);
    if (!text) continue;
    const justify = resolveCarrierJustify(el, grid);
    rows.push({
      text,
      justify,
      _receipt: true,
      _o: order.get(el),
      _el: el,
    });
  }

  const unknownTextEls = [];
  for (const el of all) {
    if (!visible(el) || isUiChromeControl(el)) continue;
    if (carriers.some((c) => c.contains(el) || el.contains(c))) continue;
    if (receiptFlexEls.some((r) => r.contains(el) || el.contains(r))) continue;
    if (unknownTextEls.some((u) => u.contains(el))) continue;
    if (el.children.length === 0) {
      const text = (el.innerText || "").trim();
      if (!text || isTimestampOnly(text) || isHeaderChrome(el, text, gridRect)) continue;
      unknownTextEls.push(el);
      rows.push({
        text: text.slice(0, 2000),
        justify: "unknown",
        _receipt: isStandaloneReadReceipt(el, text, "unknown", grid, gridRect),
        _o: order.get(el),
        _el: el,
      });
      continue;
    }
    const onlyInlineDescendants = [...el.querySelectorAll("*")].every((d) =>
      INLINE_TAGS.has(d.tagName),
    );
    if (!hasMeaningfulDirectText(el, gridRect) && !onlyInlineDescendants) continue;
    if (!hasNonChromeText(el, gridRect)) continue;
    const text = cleanText(el, receiptFlexEls);
    if (!text || isTimestampOnly(text) || isHeaderChrome(el, text, gridRect)) continue;
    unknownTextEls.push(el);
    rows.push({
      text,
      justify: "unknown",
      _receipt: isStandaloneReadReceipt(el, text, "unknown", grid, gridRect, {
        excludedEls: receiptFlexEls,
      }),
      _o: order.get(el),
      _el: el,
    });
  }

  // Retain direct text on containers that also wrap a nested horizontal-flex
  // carrier (which otherwise skips the container above).
  for (const el of all) {
    if (!visible(el) || isUiChromeControl(el)) continue;
    if (carriers.some((c) => c.contains(el))) continue;
    if (receiptFlexEls.some((r) => r.contains(el))) continue;
    if (!carriers.some((c) => el.contains(c)) && !receiptFlexEls.some((r) => el.contains(r))) {
      continue;
    }
    if (unknownTextEls.some((u) => u.contains(el))) continue;
    const text = directTextOf(el, gridRect);
    if (!text) continue;
    const justify = resolveCarrierJustify(el, grid);
    let orderIdx = order.get(el);
    let seenMeaningfulBeforeCarrier = false;
    let lastPrecedingCarrierMaxOrder = -1;
    for (const node of el.childNodes || []) {
      if (node && node.nodeType === 3) {
        const txt = String(node.textContent || "").trim();
        if (txt && !isTimestampOnly(txt) && !isHeaderChrome(el, txt, gridRect)) {
          if (lastPrecedingCarrierMaxOrder < 0) seenMeaningfulBeforeCarrier = true;
        }
      } else if (node && typeof node === "object" && node.tagName) {
        if (
          carriers.some((c) => node === c || node.contains(c)) ||
          receiptFlexEls.some((r) => node === r || node.contains(r))
        ) {
          const descendants = [node, ...node.querySelectorAll("*")];
          for (const d of descendants) {
            const idx = order.get(d);
            if (typeof idx === "number" && idx > lastPrecedingCarrierMaxOrder) {
              lastPrecedingCarrierMaxOrder = idx;
            }
          }
        }
      }
    }
    if (!seenMeaningfulBeforeCarrier && lastPrecedingCarrierMaxOrder >= 0) {
      orderIdx = lastPrecedingCarrierMaxOrder + 0.5;
    }
    rows.push({
      text,
      justify,
      _receipt: isStandaloneReadReceipt(el, text, justify, grid, gridRect, {
        directTextOnly: true,
      }),
      _o: orderIdx,
      _el: el,
    });
  }

  const mediaEls = all.filter((el) => {
    if (!MEDIA_TAGS.has(el.tagName) || !visible(el) || isExcludedMedia(el, grid, gridRect)) {
      return false;
    }
    if (carriers.some((c) => c.contains(el))) return false;
    if (receiptFlexEls.some((r) => r.contains(el))) return false;
    if (unknownTextEls.some((u) => u.contains(el))) return false;
    return true;
  });
  const topMedia = mediaEls.filter((el) => !mediaEls.some((o) => o !== el && o.contains(el)));
  const readMediaText = (node) => {
    const aria = String(node.getAttribute("aria-label") || "").trim();
    if (aria) return aria;
    const title = String(node.getAttribute("title") || "").trim();
    if (title) return title;
    return "";
  };
  const resolveMediaLabel = (mediaEl) => {
    const own = readMediaText(mediaEl);
    if (own) return own.slice(0, 2000);
    let cur = mediaEl.parentElement;
    while (cur && cur !== grid) {
      if (carriers.some((c) => cur.contains(c))) break;
      if (unknownTextEls.some((u) => cur.contains(u))) break;
      if (topMedia.some((m) => m !== mediaEl && cur.contains(m))) break;
      if (hasNonChromeText(cur, gridRect)) break;
      const label = readMediaText(cur);
      if (label) return label.slice(0, 2000);
      cur = cur.parentElement;
    }
    return "[media]";
  };
  for (const mediaEl of topMedia) {
    rows.push({
      text: resolveMediaLabel(mediaEl),
      justify: "unknown",
      _receipt: false,
      _o: order.get(mediaEl),
      _el: mediaEl,
    });
  }

  rows.sort((a, b) => a._o - b._o);
  const filteredRows = stripProfileIntroRows(rows, grid, gridRect, carriers);

  // Strip standalone read-receipt rows ONLY from the trailing end of the
  // conversation and ONLY when preceded by an outgoing (flex-end) message,
  // so real mid-thread replies or outgoing replies to a buyer ("Terkirim")
  // are never dropped.
  let end = filteredRows.length;
  while (end > 0 && filteredRows[end - 1]._receipt) {
    end -= 1;
  }
  const hasTrailingReceipts = end < filteredRows.length;
  const precededByOutgoing = end > 0 && filteredRows[end - 1].justify === "flex-end";
  const finalRows =
    hasTrailingReceipts && precededByOutgoing ? filteredRows.slice(0, end) : filteredRows;
  return finalRows.map(({ text, justify }) => ({ text, justify }));
}

const THREADS_DM_MESSAGES_JS = serializeBrowserScript("THREADS_DM_MESSAGES", extractMessagesDom, [
  ...ACTIVE_GRID_DEPS,
  ...MESSAGE_HELPER_DEPS,
]);

module.exports = {
  THREADS_DM_MESSAGES_JS,
  extractMessagesDom,
};
