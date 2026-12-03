const crypto = require("node:crypto");
const {
  SELECTORS,
  isInstagramLoginUrl,
  normalizeInstagramThreadUrl,
} = require("./instagramBrowser");

const MAX_MESSAGE_CHARS = 1000;
const INBOX_MAX_THREADS = 10;

function logInfo(log, message) {
  if (log && typeof log.info === "function") log.info(message);
}

function logFallback(log, message) {
  if (log && typeof log.warn === "function") log.warn(`[FALLBACK] ${message}`);
}
const THREAD_MESSAGES_JS = `
  (() => {
    const nodes = Array.from(
      document.querySelectorAll('div[role="article"][aria-roledescription="message"]'),
    );
    const senderButtons = Array.from(document.querySelectorAll('[aria-label]'))
      .map((node) => {
        const label = node.getAttribute('aria-label') || '';
        const match = label.match(/(?:from|dari)\\s+@?([a-z0-9._]{1,30})/i);
        if (!match) return null;
        const rect = node.getBoundingClientRect();
        return { sender: match[1].toLowerCase(), top: rect.top, bottom: rect.bottom };
      })
      .filter(Boolean);
    const senderOf = (node) => {
      const rect = node.getBoundingClientRect();
      if (!rect.height) return '';
      const senders = new Set();
      for (const button of senderButtons) {
        const overlap =
          Math.min(rect.bottom, button.bottom) - Math.max(rect.top, button.top);
        if (overlap > rect.height / 2) senders.add(button.sender);
      }
      return senders.size === 1 ? [...senders][0] : '';
    };
    const sideOf = (node) => {
      let list = node.parentElement;
      while (list) {
        const overflow = getComputedStyle(list).overflowY;
        if (overflow === 'scroll' || overflow === 'auto') break;
        list = list.parentElement;
      }
      if (!list) return '';
      const rect = node.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      if (!listRect.width) return '';
      const center = rect.x + rect.width / 2;
      const listCenter = listRect.x + listRect.width / 2;
      if (Math.abs(center - listCenter) <= 12) return '';
      return center > listCenter ? 'out' : 'in';
    };
    return nodes
      .map((node) => ({
        text: (node.innerText || '').trim().slice(0, 2000),
        sender: senderOf(node),
        side: sideOf(node),
      }))
      .filter((item) => item.text);
  })()
`;

function requireFunctions(beforeSubmit, onSubmitted) {
  if (typeof beforeSubmit !== "function" || typeof onSubmitted !== "function")
    throw new Error("INSTAGRAM_DM_CALLBACK_INVALID");
}

function normalizeInstagramUsername(value) {
  return String(value || "")
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
}

/**
 * Direction comes from the per-message action labels ("React to message from
 * <username>") so it is exact. Layout alone is kept only as an unverified
 * fallback, never enough to authorize an automatic reply.
 * @param {{sender?: string, side?: string}} row
 * @param {string} username
 */
function classifyInstagramMessage(row, username) {
  const expected = normalizeInstagramUsername(username);
  const sender = normalizeInstagramUsername(row?.sender);
  if (sender && expected) return { isOutgoing: sender === expected, directionVerified: true };
  const side = row?.side === "out" ? "out" : row?.side === "in" ? "in" : null;
  if (side) return { isOutgoing: side === "out", directionVerified: false };
  return { isOutgoing: false, directionVerified: false };
}

function buildMessageId(threadUrl, row, occurrence, isOutgoing) {
  const direction = isOutgoing ? "out" : "in";
  return crypto
    .createHash("sha1")
    .update(`${threadUrl}\0${direction}\0${row.text}\0${occurrence}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}

async function assertInstagramThreadReady(page, threadUrl) {
  if (isInstagramLoginUrl(page.url())) throw new Error("INSTAGRAM_ACCOUNT_BLOCKED");
  if (normalizeInstagramThreadUrl(page.url()) !== threadUrl)
    throw new Error("INSTAGRAM_THREAD_MISMATCH");
}

async function composerState(page) {
  const composer = page.locator(SELECTORS.composer.join(", ")).first();
  const count = await composer.count();
  if (count !== 1) throw new Error("INSTAGRAM_COMPOSER_AMBIGUOUS");
  return composer;
}

async function composerText(composer) {
  return String(
    await composer.evaluate((node) => {
      const box = /** @type {any} */ (node);
      return box.value || box.innerText || "";
    }),
  );
}

function inboxBuyer(innerText) {
  const lines = String(innerText || "")
    .split(/\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length < 2 || !lines.includes("·")) return null;
  return lines[0].slice(0, 100);
}

async function readInstagramInbox(page, { log = null } = {}) {
  const inboxUrl = "https://www.instagram.com/direct/inbox/";
  logInfo(log, "[FLOW] inbox: buka daftar DM");
  await page.goto(inboxUrl, { waitUntil: "domcontentloaded" });
  if (isInstagramLoginUrl(page.url())) throw new Error("INSTAGRAM_ACCOUNT_BLOCKED");
  const threads = [];
  let parsed = 0;
  const rows = page.locator('div[role="button"]');
  // Inbox is a client-rendered list; give React time to paint the rows.
  await page.waitForTimeout(4000);
  const total = await rows.count();
  logInfo(log, `[FLOW] inbox: ${total} tombol, memindai maksimal ${INBOX_MAX_THREADS} thread`);
  for (let index = 0; index < total && threads.length < INBOX_MAX_THREADS; index += 1) {
    const buyer = inboxBuyer(
      await rows
        .nth(index)
        .innerText()
        .catch(() => ""),
    );
    if (!buyer) continue;
    parsed += 1;
    await rows.nth(index).click();
    let href = null;
    for (let wait = 0; wait < 10 && !href; wait += 1) {
      await page.waitForTimeout(400);
      href = normalizeInstagramThreadUrl(page.url());
    }
    if (href && !threads.some((thread) => thread.href === href)) {
      threads.push({ href, buyer });
      logInfo(log, `[FLOW] inbox: "${buyer}" -> ${href}`);
    } else if (!href) {
      logInfo(log, `[FLOW] inbox: "${buyer}" tidak menghasilkan URL thread`);
    }
    await page.goto(inboxUrl, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(2000);
  }
  // Rows that look like conversations must resolve to a thread URL; otherwise
  // the DOM changed and the sync should fail instead of reporting a silent 0.
  if (parsed > 0 && threads.length === 0) throw new Error("INSTAGRAM_INBOX_UNRESOLVED");
  logInfo(log, `[FLOW] inbox: ${parsed} baris dikenali, ${threads.length} thread unik`);
  return threads;
}

/** @param {any} page @param {{threadUrl?: string, username?: string, log?: any}} options */
async function readInstagramThread(page, { threadUrl, username = "", log = null } = {}) {
  const normalized = normalizeInstagramThreadUrl(threadUrl);
  if (!normalized) throw new Error("INSTAGRAM_THREAD_URL_INVALID");
  await page.goto(normalized, { waitUntil: "domcontentloaded" });
  await assertInstagramThreadReady(page, normalized);
  await page
    .locator('div[role="article"][aria-roledescription="message"]')
    .first()
    .waitFor({ state: "attached", timeout: 15000 })
    .catch(() => {});
  // Action labels (which carry the sender username) paint a few seconds after
  // the bubbles. Wait for them so direction does not fall back to bubble sides.
  await page
    .locator('[aria-label*="message from"], [aria-label*="message dari"]')
    .first()
    .waitFor({ state: "attached", timeout: 6000 })
    .catch(() => {});
  const rows = await page.evaluate(THREAD_MESSAGES_JS);
  const occurrences = new Map();
  let senderVerified = 0;
  let geometryFallback = 0;
  let unknown = 0;
  const messages = rows.map((row) => {
    const { isOutgoing, directionVerified } = classifyInstagramMessage(row, username);
    if (directionVerified) senderVerified += 1;
    else if (row.side === "out" || row.side === "in") geometryFallback += 1;
    else unknown += 1;
    const base = `${isOutgoing ? "out" : "in"}\0${row.text}`;
    const occurrence = occurrences.get(base) || 0;
    occurrences.set(base, occurrence + 1);
    return {
      messageId: buildMessageId(normalized, row, occurrence, isOutgoing),
      text: row.text,
      isOutgoing,
      directionVerified,
    };
  });
  logInfo(
    log,
    `[FLOW] thread ${normalized}: ${rows.length} pesan, arah terverifikasi=${senderVerified}, fallback posisi=${geometryFallback}, tidak dikenal=${unknown}`,
  );
  if (geometryFallback > 0)
    logFallback(
      log,
      `thread ${normalized}: ${geometryFallback} pesan memakai posisi bubble, tidak boleh memicu balasan otomatis`,
    );
  return messages;
}

/**
 * @param {any} page
 * @param {string} engine
 * @param {string} text
 * @param {{threadUrl?: string, beforeSubmit?: any, onSubmitted?: any, log?: any}} options
 */
async function sendInstagramText(
  page,
  engine,
  text,
  { threadUrl, beforeSubmit, onSubmitted, log = null } = {},
) {
  requireFunctions(beforeSubmit, onSubmitted);
  const message = String(text || "").trim();
  if (!message || message.length > MAX_MESSAGE_CHARS) throw new Error("INSTAGRAM_MESSAGE_INVALID");
  const normalized = normalizeInstagramThreadUrl(threadUrl);
  if (!normalized) throw new Error("INSTAGRAM_THREAD_URL_INVALID");
  await assertInstagramThreadReady(page, normalized);

  let composer = await composerState(page);
  if ((await composerText(composer)).trim()) throw new Error("INSTAGRAM_COMPOSER_NOT_EMPTY");

  const reserved = await beforeSubmit();
  if (!reserved) throw new Error("INSTAGRAM_ATTEMPT_BLOCKED");
  logInfo(log, "[FLOW] DM: reservasi attempt diterima");

  try {
    await assertInstagramThreadReady(page, normalized);
    composer = await composerState(page);
    if ((await composerText(composer)).trim()) throw new Error("INSTAGRAM_COMPOSER_NOT_EMPTY");
    await composer.click();
    await page.keyboard.insertText(message);
    const typed = await composerText(composer);
    if (typed.trim() !== message) throw new Error("INSTAGRAM_COMPOSER_TEXT_MISMATCH");
    logInfo(log, `[FLOW] DM: ${message.length} char terverifikasi di composer`);
    await page.keyboard.press("Enter");
    logInfo(log, "[FLOW] DM: Enter dikirim, menunggu composer kosong");
    await page.waitForFunction(() => {
      const node = document.querySelector(
        'textarea[aria-label*="message" i], div[contenteditable="true"][role="textbox"]',
      );
      if (!node) return false;
      const box = /** @type {any} */ (node);
      return !String(box.value || box.textContent || "").trim();
    });
    await assertInstagramThreadReady(page, normalized);
    const saved = await onSubmitted();
    if (!saved) throw new Error("INSTAGRAM_SUBMIT_UNCERTAIN");
    logInfo(log, "[FLOW] DM: submit dicatat, delivery belum terverifikasi");
    return { status: "submitted", deliveryVerified: false };
  } catch (error) {
    if (error && error.code === "INSTAGRAM_SUBMIT_UNCERTAIN") throw error;
    const wrapped = /** @type {Error & {code?: string, cause?: unknown}} */ (
      new Error("INSTAGRAM_SUBMIT_UNCERTAIN")
    );
    wrapped.code = "INSTAGRAM_SUBMIT_UNCERTAIN";
    wrapped.cause = error;
    throw wrapped;
  }
}

module.exports = {
  MAX_MESSAGE_CHARS,
  assertInstagramThreadReady,
  classifyInstagramMessage,
  composerState,
  inboxBuyer,
  readInstagramInbox,
  readInstagramThread,
  sendInstagramText,
};
