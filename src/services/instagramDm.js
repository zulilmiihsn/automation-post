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

const THREAD_MESSAGES_JS = `
  (() => {
    const nodes = Array.from(
      document.querySelectorAll('div[role="article"][aria-roledescription="message"]'),
    );
    const senderButtons = Array.from(document.querySelectorAll('[aria-label]'))
      .map((node) => {
        const label = node.getAttribute('aria-label') || '';
        const match = label.match(/(?:message\\s+from|pesan\\s+dari)\\s+@?([a-z0-9._]{1,30})/i);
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
    // Bubble alignment from the nearest horizontal flex ancestor, mapped to
    // its visual side (row-reverse flips justify). Reel/clip share rows
    // render no sender labels at all, so alignment is their only evidence.
    const justifyOf = (node) => {
      let cur = node;
      for (let d = 0; d < 5 && cur; d += 1) {
        const cs = getComputedStyle(cur);
        const isFlex = cs.display === 'flex' || cs.display === 'inline-flex';
        const isRow = cs.flexDirection === 'row' || cs.flexDirection === 'row-reverse';
        const isJustified =
          cs.justifyContent === 'flex-start' || cs.justifyContent === 'flex-end';
        if (isFlex && isRow && isJustified) {
          if (cs.flexDirection === 'row-reverse') {
            return cs.justifyContent === 'flex-start' ? 'flex-end' : 'flex-start';
          }
          return cs.justifyContent;
        }
        cur = cur.parentElement;
      }
      return 'unknown';
    };
    // Never drop non-text rows: a media-only latest message must stay as an
    // unverified row so sends block instead of replying to an older text.
    return nodes.map((node) => ({
      text:
        (node.innerText || '').trim().slice(0, 2000) ||
        '[Pesan nonteks: isi tidak dapat diverifikasi]',
      sender: senderOf(node),
      justify: justifyOf(node),
    }));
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

const NON_TEXT_PLACEHOLDER = "[Pesan nonteks: isi tidak dapat diverifikasi]";

/**
 * Direction evidence, in order: (1) exact per-message action label ("React
 * to message from <username>"); (2) bubble alignment from the nearest
 * horizontal flex ancestor (visual side), which covers reel/clip share rows
 * that render no sender labels at all. Media-only/non-text placeholder rows
 * always stay unverified.
 * @param {{sender?: string, text?: string, justify?: string}} row
 * @param {string} username
 */
function classifyInstagramMessage(row, username) {
  if (row && typeof row === "object" && "text" in row) {
    const cleanText = String(row.text || "").trim();
    if (!cleanText || cleanText === NON_TEXT_PLACEHOLDER) {
      return { isOutgoing: null, directionVerified: false };
    }
  }
  const expected = normalizeInstagramUsername(username);
  const sender = normalizeInstagramUsername(row?.sender);
  if (sender && expected) return { isOutgoing: sender === expected, directionVerified: true };
  if (row?.justify === "flex-end") return { isOutgoing: true, directionVerified: true };
  if (row?.justify === "flex-start") return { isOutgoing: false, directionVerified: true };
  return { isOutgoing: null, directionVerified: false };
}

function buildMessageId(threadUrl, row, occurrence, direction) {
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
  const composer = page.locator(SELECTORS.composer);
  const count = await composer.count();
  if (count !== 1) throw new Error("INSTAGRAM_COMPOSER_AMBIGUOUS");
  return composer.first();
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

/** @param {any} page @param {{threadUrl?: string, username?: string, log?: any, skipNavigate?: boolean, waitForMessagesMs?: number, waitForLabelsMs?: number}} options */
async function readInstagramThread(
  page,
  {
    threadUrl,
    username = "",
    log = null,
    skipNavigate = false,
    waitForMessagesMs = 15000,
    waitForLabelsMs = 6000,
  } = {},
) {
  const normalized = normalizeInstagramThreadUrl(threadUrl);
  if (!normalized) throw new Error("INSTAGRAM_THREAD_URL_INVALID");
  if (!skipNavigate) {
    await page.goto(normalized, { waitUntil: "domcontentloaded" });
  }
  await assertInstagramThreadReady(page, normalized);
  if (waitForMessagesMs > 0 && typeof page.locator === "function") {
    const msgLoc = page.locator('div[role="article"][aria-roledescription="message"]');
    const firstMsg = typeof msgLoc?.first === "function" ? msgLoc.first() : null;
    if (firstMsg && typeof firstMsg.waitFor === "function") {
      await firstMsg.waitFor({ state: "attached", timeout: waitForMessagesMs }).catch(() => {});
    }
  }
  // Action labels (which carry the sender username) paint a few seconds after
  // the bubbles. Wait for them so sender identity is verified cleanly.
  if (waitForLabelsMs > 0 && typeof page.locator === "function") {
    const labelLoc = page.locator('[aria-label*="message from"], [aria-label*="pesan dari"]');
    const firstLabel = typeof labelLoc?.first === "function" ? labelLoc.first() : null;
    if (firstLabel && typeof firstLabel.waitFor === "function") {
      await firstLabel.waitFor({ state: "attached", timeout: waitForLabelsMs }).catch(() => {});
    }
  }
  const rawRows = await page.evaluate(THREAD_MESSAGES_JS);
  const rows = Array.isArray(rawRows) ? rawRows : [];
  const occurrences = new Map();
  let senderVerified = 0;
  let unknown = 0;
  const messages = rows.map((row) => {
    const { isOutgoing, directionVerified } = classifyInstagramMessage(row, username);
    if (directionVerified) senderVerified += 1;
    else unknown += 1;
    const direction = isOutgoing === true ? "out" : isOutgoing === false ? "in" : "unknown";
    const base = `${direction}\0${row.text}`;
    const occurrence = occurrences.get(base) || 0;
    occurrences.set(base, occurrence + 1);
    return {
      messageId: buildMessageId(normalized, row, occurrence, direction),
      text: row.text,
      isOutgoing,
      directionVerified,
    };
  });
  logInfo(
    log,
    `[FLOW] thread ${normalized}: ${rows.length} pesan, arah terverifikasi=${senderVerified}, tidak dikenal=${unknown}`,
  );
  return messages;
}

/**
 * @param {any} page
 * @param {string} engine
 * @param {string} text
 * @param {{threadUrl?: string, username?: string, beforeSubmit?: any, onSubmitted?: any, log?: any}} options
 */
async function sendInstagramText(
  page,
  engine,
  text,
  { threadUrl, username = "", beforeSubmit, onSubmitted, log = null } = {},
) {
  requireFunctions(beforeSubmit, onSubmitted);
  const message = String(text || "").trim();
  if (!message || message.length > MAX_MESSAGE_CHARS) throw new Error("INSTAGRAM_MESSAGE_INVALID");
  const normalized = normalizeInstagramThreadUrl(threadUrl);
  if (!normalized) throw new Error("INSTAGRAM_THREAD_URL_INVALID");
  const normalizedUsername = normalizeInstagramUsername(username);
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
    let beforeMessages = null;
    if (normalizedUsername && typeof page.evaluate === "function") {
      beforeMessages = await readInstagramThread(page, {
        threadUrl: normalized,
        username: normalizedUsername,
        skipNavigate: true,
        waitForMessagesMs: 0,
        waitForLabelsMs: 0,
      }).catch(() => null);
    }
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

    let verifiedMessageId = null;
    if (
      normalizedUsername &&
      Array.isArray(beforeMessages) &&
      typeof page.evaluate === "function"
    ) {
      // IG bubble innerText wraps long lines and drops emoji spans, so match
      // on whitespace/emoji-normalized text (new messageId still required).
      const normalizeBubble = (value) =>
        String(value || "")
          .replace(/\s+/g, "")
          .replace(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, "");
      const wanted = normalizeBubble(message);
      const beforeIds = new Set(beforeMessages.map((item) => item.messageId));
      const beforeOutgoingCount = beforeMessages.filter(
        (item) =>
          normalizeBubble(item.text) === wanted &&
          item.isOutgoing === true &&
          item.directionVerified,
      ).length;
      for (let attempt = 0; attempt < 6; attempt += 1) {
        if (normalizeInstagramThreadUrl(page.url()) !== normalized) {
          verifiedMessageId = null;
          break;
        }
        const afterMessages = await readInstagramThread(page, {
          threadUrl: normalized,
          username: normalizedUsername,
          skipNavigate: true,
          waitForMessagesMs: 1000,
          waitForLabelsMs: 1500,
        }).catch(() => []);
        const afterOutgoing = afterMessages.filter(
          (item) =>
            normalizeBubble(item.text) === wanted &&
            item.isOutgoing === true &&
            item.directionVerified,
        );
        const newBubbles = afterOutgoing.filter((item) => !beforeIds.has(item.messageId));
        if (afterOutgoing.length > beforeOutgoingCount && newBubbles.length > 0) {
          if (normalizeInstagramThreadUrl(page.url()) === normalized) {
            verifiedMessageId = newBubbles[newBubbles.length - 1].messageId;
          }
          break;
        }
        if (attempt < 5 && typeof page.waitForTimeout === "function") {
          await page.waitForTimeout(500);
        } else {
          break;
        }
      }
    }

    const deliveryVerified = Boolean(verifiedMessageId);
    const saved = await onSubmitted(deliveryVerified);
    if (!saved) throw new Error("INSTAGRAM_SUBMIT_UNCERTAIN");
    logInfo(log, `[FLOW] DM: submit dicatat, terverifikasi=${deliveryVerified}`);
    return {
      status: deliveryVerified ? "submitted" : "unverified",
      deliveryVerified,
      messageId: verifiedMessageId,
    };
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
