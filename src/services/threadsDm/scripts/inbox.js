/* global document */
const { serializeBrowserScript } = require("./serialize");

// Inbox rows are anchors to /messages/t/<id>; first line is the counterpart
// name, second line the latest preview. The nav "Messages" anchor points to
// the open thread too, so navigation elements are excluded. Each tab exposes
// its own empty placeholder so one tab's marker never resolves the other tab.
function readInboxDom() {
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const byHref = new Map();
  const anchors = /** @type {any[]} */ ([...document.querySelectorAll('a[href*="/messages/t/"]')]);
  for (const anchor of anchors) {
    if (!visible(anchor) || anchor.closest("nav")) continue;
    const href = anchor.getAttribute("href") || "";
    const lines = (anchor.innerText || "")
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 2 || lines[0] === "Messages") continue;
    if (!byHref.has(href)) byHref.set(href, { href, username: lines[0], preview: lines[1] || "" });
  }
  const body = /** @type {any} */ (document.body);
  const bodyText = body.innerText || "";
  return {
    rows: [...byHref.values()],
    emptyInbox: bodyText.includes("No messages yet"),
    emptyRequests: bodyText.includes("No message requests yet"),
  };
}

const THREADS_DM_INBOX_JS = serializeBrowserScript("THREADS_DM_INBOX", readInboxDom);

module.exports = {
  THREADS_DM_INBOX_JS,
  readInboxDom,
};
