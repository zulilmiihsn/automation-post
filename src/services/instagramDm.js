const {
  SELECTORS,
  isInstagramLoginUrl,
  normalizeInstagramThreadUrl,
} = require("./instagramBrowser");

const MAX_MESSAGE_CHARS = 1000;
const THREAD_BUBBLE_JS = `
  (() => {
    const nodes = Array.from(document.querySelectorAll('[data-message-id], [role="row"]'));
    return nodes.map((node) => ({
      messageId: node.getAttribute('data-message-id') || '',
      label: node.getAttribute('aria-label') || '',
      text: (node.innerText || '').trim().slice(0, 1000),
    })).filter((item) => item.text);
  })()
`;

function requireFunctions(beforeSubmit, onSubmitted) {
  if (typeof beforeSubmit !== "function" || typeof onSubmitted !== "function")
    throw new Error("INSTAGRAM_DM_CALLBACK_INVALID");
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

async function readInstagramInbox(page) {
  await page.goto("https://www.instagram.com/direct/inbox/", { waitUntil: "domcontentloaded" });
  if (isInstagramLoginUrl(page.url())) throw new Error("INSTAGRAM_ACCOUNT_BLOCKED");
  const rows = await page.locator(SELECTORS.threadRow).evaluateAll((nodes) =>
    nodes.map((node) => ({
      href: node.getAttribute("href") || "",
      label: (node.getAttribute("aria-label") || node.textContent || "").trim().slice(0, 200),
    })),
  );
  return rows
    .map((row) => ({
      href: normalizeInstagramThreadUrl(row.href),
      buyer: row.label.replace(/\s+/g, " ").slice(0, 100),
    }))
    .filter((row) => row.href);
}

/** @param {any} page @param {{threadUrl?: string, username?: string}} options */
async function readInstagramThread(page, { threadUrl, username = "" } = {}) {
  const normalized = normalizeInstagramThreadUrl(threadUrl);
  if (!normalized) throw new Error("INSTAGRAM_THREAD_URL_INVALID");
  await page.goto(normalized, { waitUntil: "domcontentloaded" });
  await assertInstagramThreadReady(page, normalized);
  const rows = await page.evaluate(THREAD_BUBBLE_JS);
  const expected = String(username || "")
    .replace(/^@/, "")
    .toLowerCase();
  return rows.map((row) => {
    const label = String(row.label || "").toLowerCase();
    const selfMatch = Boolean(expected) && label.includes(expected);
    const otherMatch = Boolean(expected) && !selfMatch && /[a-z0-9._]{1,30}/.test(label);
    return {
      messageId: row.messageId || null,
      text: row.text,
      isOutgoing: selfMatch,
      directionVerified: Boolean(expected) && selfMatch !== otherMatch,
    };
  });
}

/**
 * @param {any} page
 * @param {string} engine
 * @param {string} text
 * @param {{threadUrl?: string, beforeSubmit?: any, onSubmitted?: any}} options
 */
async function sendInstagramText(
  page,
  engine,
  text,
  { threadUrl, beforeSubmit, onSubmitted } = {},
) {
  requireFunctions(beforeSubmit, onSubmitted);
  const message = String(text || "").trim();
  if (!message || message.length > MAX_MESSAGE_CHARS) throw new Error("INSTAGRAM_MESSAGE_INVALID");
  const normalized = normalizeInstagramThreadUrl(threadUrl);
  if (!normalized) throw new Error("INSTAGRAM_THREAD_URL_INVALID");
  await assertInstagramThreadReady(page, normalized);

  let composer = await composerState(page);
  if (String((await composer.inputValue()) || "").trim())
    throw new Error("INSTAGRAM_COMPOSER_NOT_EMPTY");

  const reserved = await beforeSubmit();
  if (!reserved) throw new Error("INSTAGRAM_ATTEMPT_BLOCKED");

  try {
    await assertInstagramThreadReady(page, normalized);
    composer = await composerState(page);
    if (String((await composer.inputValue()) || "").trim())
      throw new Error("INSTAGRAM_COMPOSER_NOT_EMPTY");
    await composer.click();
    await page.keyboard.insertText(message);
    const typed = String((await composer.inputValue()) || "");
    if (typed.trim() !== message) throw new Error("INSTAGRAM_COMPOSER_TEXT_MISMATCH");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => {
      const node = document.querySelector(
        'textarea[aria-label*="message" i], div[contenteditable="true"][role="textbox"]',
      );
      const box = /** @type {any} */ (node);
      return !box || !String(box.value || box.textContent || "").trim();
    });
    await assertInstagramThreadReady(page, normalized);
    const saved = await onSubmitted();
    if (!saved) throw new Error("INSTAGRAM_SUBMIT_UNCERTAIN");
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
  composerState,
  readInstagramInbox,
  readInstagramThread,
  sendInstagramText,
};
