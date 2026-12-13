const crypto = require("node:crypto");
const { isThreadsLoginUrl } = require("./threadsBrowser");

const MAX_MESSAGE_CHARS = 1000;
const THREADS_DM_BASE_URL = "https://www.threads.com/messages";
const THREADS_DM_NEW_URL = `${THREADS_DM_BASE_URL}/new`;

// Inbox rows are anchors to /messages/t/<id>; first line is the counterpart
// name, second line the latest preview. The nav "Messages" anchor points to
// the open thread too, so navigation elements are excluded.
const THREADS_DM_INBOX_JS = `
(() => {
  /*THREADS_DM_INBOX*/
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const byHref = new Map();
  for (const anchor of document.querySelectorAll('a[href*="/messages/t/"]')) {
    if (!visible(anchor) || anchor.closest('nav')) continue;
    const href = anchor.getAttribute('href') || '';
    const lines = (anchor.innerText || '').split('\\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2 || lines[0] === 'Messages') continue;
    if (!byHref.has(href)) byHref.set(href, { href, username: lines[0], preview: lines[1] || '' });
  }
  return {
    rows: [...byHref.values()],
    empty: (document.body.innerText || '').includes('No messages yet'),
  };
})()
`;

// Direction comes from the bubble wrapper alignment computed style
// (flex-end = own message on the right, flex-start = counterpart). Bubble
// carriers are the deepest flex-aligned elements inside the grid; group
// containers above them also carry flex alignment and are excluded because
// they contain a carrier. Anything else stays unverified instead of
// guessing from geometry.
const THREADS_DM_MESSAGES_JS = `
(() => {
  /*THREADS_DM_MESSAGES*/
  const grid = document.querySelector('[role="grid"]');
  if (!grid) return [];
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  const carriers = [];
  for (const el of grid.querySelectorAll('*')) {
    if (!visible(el)) continue;
    const justify = getComputedStyle(el).justifyContent;
    if (justify !== 'flex-end' && justify !== 'flex-start') continue;
    const text = (el.innerText || '').trim();
    if (!text) continue;
    carriers.push({ el, text, justify });
  }
  return carriers
    .filter((c) => !carriers.some((o) => o !== c && c.el.contains(o.el)))
    .map((c) => ({ text: c.text.slice(0, 2000), justify: c.justify }));
})()
`;

function logInfo(log, message) {
  if (log && typeof log.info === "function") log.info(message);
}

function normalizeThreadsUsername(value) {
  return String(value || "")
    .trim()
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
}

function isValidThreadsDmUsername(value) {
  return /^[a-z0-9._]{1,30}$/.test(normalizeThreadsUsername(value));
}

function normalizeThreadsDmThreadUrl(value) {
  try {
    const url = new URL(String(value || ""), "https://www.threads.com");
    if (!/(^|\.)threads\.(com|net)$/i.test(url.hostname)) return null;
    const match = url.pathname.match(/^\/messages\/t\/([A-Za-z0-9_-]+)\/?$/);
    if (!match) return null;
    return `https://www.threads.com/messages/t/${match[1]}`;
  } catch (_error) {
    return null;
  }
}

function requireFunctions(beforeSubmit, onSubmitted) {
  if (typeof beforeSubmit !== "function" || typeof onSubmitted !== "function")
    throw new Error("THREADS_DM_CALLBACK_INVALID");
}

/**
 * @param {{justify?: string}} row
 */
function classifyThreadsDmMessage(row) {
  if (row?.justify === "flex-end") return { isOutgoing: true, directionVerified: true };
  if (row?.justify === "flex-start") return { isOutgoing: false, directionVerified: true };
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

function assertDmPageReady(page) {
  if (isThreadsLoginUrl(page.url())) throw new Error("THREADS_ACCOUNT_BLOCKED");
}

async function dismissOnboarding(page) {
  const button = page.getByRole("button", { name: /^Continue$/i });
  if ((await button.count()) > 0) {
    await button
      .first()
      .click()
      .catch(() => {});
    await page.waitForTimeout(800);
  }
}

async function assertThreadsDmRecipient(page, username) {
  const expected = normalizeThreadsUsername(username);
  if (!isValidThreadsDmUsername(expected)) return false;
  return Boolean(
    await page.evaluate((value) => {
      /*THREADS_DM_RECIPIENT*/
      const wanted = String(value || "").toLowerCase();
      const chip = [...document.querySelectorAll("[aria-label]")].some(
        (el) => (el.getAttribute("aria-label") || "").toLowerCase() === `remove ${wanted}`,
      );
      if (chip) return true;
      return [...document.querySelectorAll('a[href^="/@"]')].some((link) => {
        const hrefUser = (link.getAttribute("href") || "").slice(2).split("/")[0].toLowerCase();
        const rect = link.getBoundingClientRect();
        return hrefUser === wanted && rect.top < 140 && rect.width > 0;
      });
    }, expected),
  );
}

async function readThreadsDmHeaderUsername(page) {
  return (
    (await page.evaluate(() => {
      /*THREADS_DM_HEADER*/
      const links = [...document.querySelectorAll('a[href^="/@"]')];
      for (const link of links) {
        const rect = link.getBoundingClientRect();
        const user = (link.getAttribute("href") || "").slice(2).split("/")[0];
        if (rect.top < 140 && rect.width > 0 && user) return user.toLowerCase();
      }
      return null;
    })) || null
  );
}

/** @param {any} page @param {{threadUrl?: string}} [options] */
async function openThreadsDmThread(page, { threadUrl } = {}) {
  const normalized = normalizeThreadsDmThreadUrl(threadUrl);
  if (!normalized) throw new Error("THREADS_DM_THREAD_URL_INVALID");
  await page.goto(normalized, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  await dismissOnboarding(page);
  assertDmPageReady(page);
  if (normalizeThreadsDmThreadUrl(page.url()) !== normalized)
    throw new Error("THREADS_DM_THREAD_MISMATCH");
  await page
    .locator('[role="grid"]')
    .first()
    .waitFor({ state: "attached", timeout: 10000 })
    .catch(() => {});
  return normalized;
}

async function searchInputOnNewMessage(page) {
  const inputs = page.locator('input[placeholder="Search"]');
  const count = await inputs.count();
  for (let index = 0; index < count; index += 1) {
    const candidate = inputs.nth(index);
    const box = await candidate.boundingBox().catch(() => null);
    // The "To:" field sits at the top of the right pane; the inbox search
    // field in the left pane is lower on this layout.
    if (box && box.y < 140 && box.width > 80) return candidate;
  }
  throw new Error("THREADS_DM_SEARCH_NOT_FOUND");
}

async function openThreadsDmByUsername(page, username, { log = null } = {}) {
  const expected = normalizeThreadsUsername(username);
  if (!isValidThreadsDmUsername(expected)) throw new Error("THREADS_DM_USERNAME_INVALID");
  await page.goto(THREADS_DM_NEW_URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  await dismissOnboarding(page);
  assertDmPageReady(page);
  const search = await searchInputOnNewMessage(page);
  await search.click();
  await search.fill(expected);
  await page.waitForFunction(
    (value) => {
      const wanted = String(value || "").toLowerCase();
      const buttons = /** @type {any[]} */ ([
        ...document.querySelectorAll('button, div[role="button"]'),
      ]);
      return buttons.some((el) => {
        const firstLine = (el.innerText || "").trim().split("\n")[0].trim().toLowerCase();
        return firstLine === wanted;
      });
    },
    expected,
    { timeout: 10000 },
  );
  const clicked = await page.evaluate((value) => {
    const wanted = String(value || "").toLowerCase();
    const buttons = /** @type {any[]} */ ([
      ...document.querySelectorAll('button, div[role="button"]'),
    ]);
    const target = buttons.find((el) => {
      const firstLine = (el.innerText || "").trim().split("\n")[0].trim().toLowerCase();
      return firstLine === wanted;
    });
    if (!target) return false;
    target.click();
    return true;
  }, expected);
  if (!clicked) throw new Error("THREADS_DM_RECIPIENT_NOT_FOUND");
  await page
    .locator('div[contenteditable="true"][role="textbox"]')
    .first()
    .waitFor({ state: "attached", timeout: 10000 });
  if (!(await assertThreadsDmRecipient(page, expected)))
    throw new Error("THREADS_DM_RECIPIENT_MISMATCH");
  logInfo(log, `[FLOW] DM Threads: percakapan @${expected} dibuka`);
  return expected;
}

async function readThreadsDmInbox(page, { log = null } = {}) {
  await page.goto(THREADS_DM_BASE_URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  await dismissOnboarding(page);
  assertDmPageReady(page);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const { rows, empty } = await page.evaluate(THREADS_DM_INBOX_JS);
    const resolved = [];
    for (const row of rows || []) {
      const href = normalizeThreadsDmThreadUrl(row.href);
      if (href && row.username)
        resolved.push({ href, username: row.username, preview: row.preview || "" });
    }
    if (resolved.length || empty) {
      logInfo(log, `[FLOW] DM Threads inbox: ${resolved.length} thread`);
      return resolved;
    }
    await page.waitForTimeout(2000);
  }
  throw new Error("THREADS_DM_INBOX_UNRESOLVED");
}

function mapMessageRows(rows, effectiveUrl) {
  const occurrences = new Map();
  let verified = 0;
  const messages = (rows || []).map((row) => {
    const { isOutgoing, directionVerified } = classifyThreadsDmMessage(row);
    if (directionVerified) verified += 1;
    const base = `${isOutgoing ? "out" : "in"}\0${row.text}`;
    const occurrence = occurrences.get(base) || 0;
    occurrences.set(base, occurrence + 1);
    return {
      messageId: buildMessageId(effectiveUrl, row, occurrence, isOutgoing),
      text: row.text,
      isOutgoing,
      directionVerified,
    };
  });
  return { messages, verified };
}

/**
 * Reads the thread already positioned in the page, or opens it by URL first
 * when threadUrl is given.
 * @param {any} page
 * @param {{threadUrl?: string, username?: string, log?: any}} options
 */
async function readThreadsDmMessages(page, { threadUrl = null, username = "", log = null } = {}) {
  let effectiveUrl = normalizeThreadsDmThreadUrl(threadUrl || page.url());
  if (threadUrl) {
    effectiveUrl = await openThreadsDmThread(page, { threadUrl });
  }
  if (!effectiveUrl) {
    const expected = normalizeThreadsUsername(username);
    effectiveUrl = expected
      ? `${THREADS_DM_BASE_URL}/new/@${expected}`
      : `${THREADS_DM_BASE_URL}/new`;
  }
  // Bubbles paint after the grid frame; poll briefly so a slow render is
  // not mistaken for an empty conversation.
  let rows = await page.evaluate(THREADS_DM_MESSAGES_JS);
  for (let attempt = 0; attempt < 6 && !(rows && rows.length); attempt += 1) {
    await page.waitForTimeout(1000);
    rows = await page.evaluate(THREADS_DM_MESSAGES_JS);
  }
  const { messages, verified } = mapMessageRows(rows, effectiveUrl);
  logInfo(
    log,
    `[FLOW] DM Threads ${effectiveUrl}: ${rows.length} pesan, arah terverifikasi=${verified}`,
  );
  return messages;
}

async function composerState(page) {
  const composer = page.locator('div[contenteditable="true"][role="textbox"]');
  const count = await composer.count();
  if (count !== 1) throw new Error("THREADS_DM_COMPOSER_AMBIGUOUS");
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

/**
 * Sends text in the conversation already open on the page. Callers position
 * the page first (openThreadsDmThread or openThreadsDmByUsername) and pass
 * username and/or threadUrl for recipient verification.
 * @param {any} page
 * @param {string} text
 * @param {{threadUrl?: string, username?: string, beforeSubmit?: any, onSubmitted?: any, log?: any}} options
 */
async function sendThreadsDmText(
  page,
  text,
  { threadUrl = null, username = "", beforeSubmit, onSubmitted, log = null } = {},
) {
  requireFunctions(beforeSubmit, onSubmitted);
  const message = String(text || "").trim();
  if (!message || message.length > MAX_MESSAGE_CHARS) throw new Error("THREADS_DM_MESSAGE_INVALID");
  const expected = normalizeThreadsUsername(username);
  const normalizedThread = threadUrl ? normalizeThreadsDmThreadUrl(threadUrl) : null;
  if (threadUrl && !normalizedThread) throw new Error("THREADS_DM_THREAD_URL_INVALID");

  assertDmPageReady(page);
  if (normalizedThread && normalizeThreadsDmThreadUrl(page.url()) !== normalizedThread)
    throw new Error("THREADS_DM_THREAD_MISMATCH");
  if (expected && !(await assertThreadsDmRecipient(page, expected)))
    throw new Error("THREADS_DM_RECIPIENT_MISMATCH");

  let composer = await composerState(page);
  if ((await composerText(composer)).trim()) throw new Error("THREADS_DM_COMPOSER_NOT_EMPTY");

  const reserved = await beforeSubmit();
  if (!reserved) throw new Error("THREADS_DM_ATTEMPT_BLOCKED");
  logInfo(log, "[FLOW] DM Threads: reservasi attempt diterima");

  try {
    assertDmPageReady(page);
    if (normalizedThread && normalizeThreadsDmThreadUrl(page.url()) !== normalizedThread)
      throw new Error("THREADS_DM_THREAD_MISMATCH");
    if (expected && !(await assertThreadsDmRecipient(page, expected)))
      throw new Error("THREADS_DM_RECIPIENT_MISMATCH");
    composer = await composerState(page);
    if ((await composerText(composer)).trim()) throw new Error("THREADS_DM_COMPOSER_NOT_EMPTY");
    await composer.click();
    await page.keyboard.insertText(message);
    const typed = await composerText(composer);
    if (typed.trim() !== message) throw new Error("THREADS_DM_COMPOSER_TEXT_MISMATCH");
    logInfo(log, `[FLOW] DM Threads: ${message.length} char terverifikasi di composer`);
    await page.keyboard.press("Enter");
    logInfo(log, "[FLOW] DM Threads: Enter dikirim, menunggu composer kosong");
    await page.waitForFunction(() => {
      const node = document.querySelector('div[contenteditable="true"][role="textbox"]');
      return Boolean(node && !String(node.textContent || "").trim());
    });
    // A fresh conversation resolves to /messages/t/<id> after the first send.
    for (let attempt = 0; attempt < 10 && !normalizeThreadsDmThreadUrl(page.url()); attempt += 1) {
      await page.waitForTimeout(500);
      if (normalizedThread) break;
    }
    const finalUrl =
      normalizeThreadsDmThreadUrl(page.url()) ||
      normalizedThread ||
      (expected ? `${THREADS_DM_BASE_URL}/new/@${expected}` : THREADS_DM_BASE_URL);
    const after = await readThreadsDmMessages(page, { username: expected, log });
    const last = after[after.length - 1];
    const deliveryVerified = Boolean(
      last && last.text === message && last.isOutgoing && last.directionVerified,
    );
    const saved = await onSubmitted();
    if (!saved) {
      const error = /** @type {Error & {code?: string}} */ (
        new Error("Pencatatan status submit tidak berhasil; reservasi harus diperiksa")
      );
      error.code = "THREADS_DM_SUBMIT_UNCERTAIN";
      throw error;
    }
    logInfo(log, `[FLOW] DM Threads: submit dicatat, terverifikasi=${deliveryVerified}`);
    return { status: "submitted", threadUrl: finalUrl, deliveryVerified };
  } catch (error) {
    if (
      error &&
      /** @type {Error & {code?: string}} */ (error).code === "THREADS_DM_SUBMIT_UNCERTAIN"
    )
      throw error;
    const wrapped = /** @type {Error & {code?: string, cause?: unknown}} */ (
      new Error("THREADS_DM_SUBMIT_UNCERTAIN")
    );
    wrapped.code = "THREADS_DM_SUBMIT_UNCERTAIN";
    wrapped.cause = error;
    throw wrapped;
  }
}

module.exports = {
  MAX_MESSAGE_CHARS,
  THREADS_DM_BASE_URL,
  THREADS_DM_NEW_URL,
  THREADS_DM_INBOX_JS,
  THREADS_DM_MESSAGES_JS,
  assertThreadsDmRecipient,
  classifyThreadsDmMessage,
  isValidThreadsDmUsername,
  normalizeThreadsDmThreadUrl,
  normalizeThreadsUsername,
  openThreadsDmByUsername,
  openThreadsDmThread,
  readThreadsDmHeaderUsername,
  readThreadsDmInbox,
  readThreadsDmMessages,
  sendThreadsDmText,
};
