const { isXChallengeUrl, isXLoginUrl } = require("../xBrowser");
const { isButtonDisabled } = require("../x/session");
const {
  MAX_MESSAGE_CHARS,
  X_DM_BASE_URL,
  X_DM_REQUESTS_URL,
  createCodedError,
  isValidXUsername,
  logInfo,
  mapMessageRows,
  normalizeXThreadUrl,
  normalizeXUsername,
  sameMessageTail,
} = require("./parsers");
const {
  X_DM_HEADER_JS,
  X_DM_INBOX_JS,
  X_DM_MESSAGES_JS,
  X_DM_SCROLL_BOTTOM_JS,
  X_DM_STATE_JS,
} = require("./domScripts");

const DM_COMPOSER_SELECTOR = '[data-testid="dmComposerTextInput"]';
const DM_SEND_BUTTON_SELECTOR = '[data-testid="dmComposerSendButton"]';
const DM_VIEWPORT_SELECTOR = '[data-testid="DmActivityViewport"]';

function requireFunctions(beforeSubmit, onSubmitted) {
  if (typeof beforeSubmit !== "function" || typeof onSubmitted !== "function") {
    throw createCodedError("X_DM_CALLBACK_INVALID");
  }
}

async function assertXDmPageState(page, { checkRestricted = false } = {}) {
  const url = typeof page?.url === "function" ? page.url() : "";
  if (isXChallengeUrl(url)) {
    throw createCodedError(
      "X_CHALLENGE_REQUIRED",
      "X_CHALLENGE_REQUIRED: Challenge/verifikasi X terdeteksi pada DM.",
    );
  }
  if (isXLoginUrl(url)) {
    throw createCodedError("X_LOGIN_REQUIRED", "X_LOGIN_REQUIRED: Sesi login X diperlukan.");
  }
  if (typeof page?.evaluate !== "function") {
    throw createCodedError(
      "X_CHALLENGE_REQUIRED",
      "X_CHALLENGE_REQUIRED: Status halaman DM X tidak dapat dibaca; dihentikan.",
    );
  }
  let state;
  try {
    state = await page.evaluate(X_DM_STATE_JS);
  } catch (_error) {
    throw createCodedError(
      "X_CHALLENGE_REQUIRED",
      "X_CHALLENGE_REQUIRED: Gagal membaca status halaman DM X; dihentikan.",
    );
  }
  if (!state || typeof state !== "object") {
    throw createCodedError(
      "X_CHALLENGE_REQUIRED",
      "X_CHALLENGE_REQUIRED: Status halaman DM X tidak valid; dihentikan.",
    );
  }
  if (state.challengeRequired) {
    throw createCodedError(
      "X_CHALLENGE_REQUIRED",
      "X_CHALLENGE_REQUIRED: Challenge/verifikasi DOM X terdeteksi.",
    );
  }
  if (state.pinRequired) {
    throw createCodedError(
      "X_DM_PIN_REQUIRED",
      "X_DM_PIN_REQUIRED: DM X terkunci PIN/passcode; dihentikan.",
    );
  }
  if (checkRestricted && state.restricted) {
    throw createCodedError(
      "X_DM_RESTRICTED",
      "X_DM_RESTRICTED: Akun tidak dapat mengirim DM pada percakapan ini.",
    );
  }
}

async function readXDmHeaderUsername(page) {
  const raw = await page.evaluate(X_DM_HEADER_JS);
  const normalized = normalizeXUsername(raw);
  return isValidXUsername(normalized) ? normalized : null;
}

async function assertXDmRecipient(page, expectedUsername) {
  const expected = normalizeXUsername(expectedUsername);
  if (!isValidXUsername(expected)) return false;
  const header = await readXDmHeaderUsername(page);
  return header === expected;
}

async function readInboxTab(page, tabUrl, { source, emptyKey }) {
  await page.goto(tabUrl, { waitUntil: "domcontentloaded" });
  if (typeof page.waitForTimeout === "function") await page.waitForTimeout(1500);
  await assertXDmPageState(page);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const result = (await page.evaluate(X_DM_INBOX_JS)) || {};
    if (result.challengeRequired) {
      throw createCodedError("X_CHALLENGE_REQUIRED");
    }
    if (result.pinRequired) {
      throw createCodedError("X_DM_PIN_REQUIRED");
    }
    const rows = Array.isArray(result.rows) ? result.rows : [];
    const empty = Boolean(result[emptyKey]);
    const resolved = [];
    for (const row of rows) {
      const href = normalizeXThreadUrl(row?.href);
      const username = normalizeXUsername(row?.username);
      if (href && isValidXUsername(username)) {
        resolved.push({
          href,
          username,
          preview: String(row?.preview || "").trim(),
          source,
        });
      }
    }
    if (resolved.length || empty) return { rows: resolved, empty, resolved: true };
    if (typeof page.waitForTimeout === "function") await page.waitForTimeout(1500);
    else break;
  }
  return { rows: [], empty: false, resolved: false };
}

/**
 * Reads both /messages and /messages/requests tabs, deduplicating with inbox precedence.
 * @param {any} page
 * @param {{log?: any}} [options]
 */
async function readXDmInbox(page, { log = null } = {}) {
  const inbox = await readInboxTab(page, X_DM_BASE_URL, {
    source: "inbox",
    emptyKey: "emptyInbox",
  });
  if (!inbox.resolved) throw createCodedError("X_DM_INBOX_UNRESOLVED");

  const requests = await readInboxTab(page, X_DM_REQUESTS_URL, {
    source: "requests",
    emptyKey: "emptyRequests",
  });
  if (!requests.resolved) throw createCodedError("X_DM_INBOX_UNRESOLVED");

  const byHref = new Map();
  for (const row of [...inbox.rows, ...requests.rows]) {
    if (!byHref.has(row.href)) byHref.set(row.href, row);
  }
  const resolved = [...byHref.values()];
  logInfo(log, `[FLOW] DM X inbox: ${resolved.length} thread`);
  return resolved;
}

/**
 * Opens a canonical X DM thread URL and validates ready/login/challenge/PIN state.
 * @param {any} page
 * @param {{threadUrl?: string}} [options]
 */
async function openXDmThread(page, { threadUrl } = {}) {
  const normalized = normalizeXThreadUrl(threadUrl);
  if (!normalized) throw createCodedError("X_DM_THREAD_URL_INVALID");
  await page.goto(normalized, { waitUntil: "domcontentloaded" });
  if (typeof page.waitForTimeout === "function") await page.waitForTimeout(1500);
  await assertXDmPageState(page);
  if (normalizeXThreadUrl(page.url()) !== normalized) {
    throw createCodedError("X_DM_THREAD_MISMATCH");
  }
  const viewport = typeof page.locator === "function" ? page.locator(DM_VIEWPORT_SELECTOR) : null;
  const firstViewport = typeof viewport?.first === "function" ? viewport.first() : null;
  if (firstViewport && typeof firstViewport.waitFor === "function") {
    await firstViewport.waitFor({ state: "attached", timeout: 8000 }).catch(() => {});
  }
  return normalized;
}

async function scrollXDmToBottom(page) {
  try {
    const res = await page.evaluate(X_DM_SCROLL_BOTTOM_JS);
    if (res && typeof res === "object" && typeof res.scrollable === "boolean") {
      if (res.foundViewport === false) {
        return {
          ok: false,
          scrollable: false,
          atBottom: false,
          wasAtBottom: false,
          moved: false,
          scrollRange: 0,
        };
      }
      const atBottom = Boolean(res.atBottom);
      return {
        ok: true,
        scrollable: res.scrollable,
        atBottom,
        wasAtBottom: typeof res.wasAtBottom === "boolean" ? res.wasAtBottom : atBottom,
        moved: Boolean(res.moved),
        scrollRange: Number.isFinite(res.scrollRange) ? res.scrollRange : 0,
      };
    }
    return {
      ok: false,
      scrollable: true,
      atBottom: false,
      wasAtBottom: false,
      moved: false,
      scrollRange: 0,
    };
  } catch (error) {
    const message = String(error?.message || error || "");
    if (message.includes("X_DM_VIEWPORT_AMBIGUOUS")) {
      throw createCodedError("X_DM_VIEWPORT_AMBIGUOUS");
    }
    return {
      ok: false,
      scrollable: true,
      atBottom: false,
      wasAtBottom: false,
      moved: false,
      scrollRange: 0,
    };
  }
}

async function hasVisibleXDmComposer(page) {
  if (typeof page?.locator !== "function") return false;
  const composer = page.locator(DM_COMPOSER_SELECTOR);
  if (!composer || typeof composer.count !== "function") return false;
  const count = await composer.count();
  if (count !== 1) return false;
  const first = typeof composer.first === "function" ? composer.first() : null;
  if (first && typeof first.isVisible === "function") {
    return Boolean(await first.isVisible().catch(() => false));
  }
  return true;
}

/**
 * Reads messages from the active or target X DM thread.
 * Fails closed with X_DM_SCROLL_NOT_BOTTOM when requireBottom is true and bottom cannot be verified.
 * @param {any} page
 * @param {{threadUrl?: string | null, username?: string, requireBottom?: boolean, log?: any}} [options]
 */
async function readXDmMessages(
  page,
  { threadUrl = null, username = "", requireBottom = false, log = null } = {},
) {
  let effectiveUrl = normalizeXThreadUrl(
    threadUrl || (typeof page.url === "function" ? page.url() : ""),
  );
  if (threadUrl) {
    const normalized = normalizeXThreadUrl(threadUrl);
    if (!normalized) throw createCodedError("X_DM_THREAD_URL_INVALID");
    effectiveUrl =
      normalizeXThreadUrl(page.url()) === normalized
        ? normalized
        : await openXDmThread(page, { threadUrl: normalized });
  }
  await assertXDmPageState(page);
  if (!effectiveUrl) {
    const expected = normalizeXUsername(username);
    effectiveUrl = expected ? `${X_DM_BASE_URL}/@${expected}` : X_DM_BASE_URL;
  }

  let scrollState = {
    ok: false,
    scrollable: false,
    atBottom: false,
    wasAtBottom: false,
    moved: false,
    scrollRange: 0,
  };
  let rows = [];
  let settled = false;

  for (let round = 0; round < 7; round += 1) {
    scrollState = await scrollXDmToBottom(page);
    if (typeof page.waitForTimeout === "function") {
      await page.waitForTimeout(round < 4 ? 400 : 1000);
    }
    rows = (await page.evaluate(X_DM_MESSAGES_JS)) || [];
    const postMountScroll = await scrollXDmToBottom(page);
    scrollState = postMountScroll;
    if (!postMountScroll.ok) continue;
    if (!rows.length) {
      if (round < 2) continue;
      if (postMountScroll.scrollable || !postMountScroll.atBottom) continue;
      if (requireBottom && !(await hasVisibleXDmComposer(page))) continue;
      if (typeof page.waitForTimeout === "function") await page.waitForTimeout(250);
      const confirmedRows = (await page.evaluate(X_DM_MESSAGES_JS)) || [];
      const confirmScroll = await scrollXDmToBottom(page);
      scrollState = confirmScroll;
      if (
        confirmScroll.ok &&
        !confirmScroll.scrollable &&
        confirmScroll.atBottom &&
        confirmedRows.length === 0 &&
        (!requireBottom || (await hasVisibleXDmComposer(page)))
      ) {
        rows = [];
        settled = true;
        break;
      }
      rows = confirmedRows;
      continue;
    }
    if (!postMountScroll.scrollable && !requireBottom) {
      settled = true;
      break;
    }
    if (!postMountScroll.atBottom || !postMountScroll.wasAtBottom || postMountScroll.moved) {
      continue;
    }
    if (typeof page.waitForTimeout === "function") await page.waitForTimeout(250);
    const confirmedRows = (await page.evaluate(X_DM_MESSAGES_JS)) || [];
    const confirmScroll = await scrollXDmToBottom(page);
    scrollState = confirmScroll;
    if (
      confirmScroll.ok &&
      confirmScroll.atBottom &&
      confirmScroll.wasAtBottom &&
      !confirmScroll.moved &&
      confirmScroll.scrollable === postMountScroll.scrollable &&
      confirmScroll.scrollRange === postMountScroll.scrollRange &&
      sameMessageTail(rows, confirmedRows)
    ) {
      rows = confirmedRows;
      settled = true;
      break;
    }
    rows = confirmedRows;
  }

  if (requireBottom && (!scrollState.ok || !scrollState.atBottom || !settled)) {
    throw createCodedError("X_DM_SCROLL_NOT_BOTTOM");
  }

  const { messages, verified } = mapMessageRows(rows, effectiveUrl);
  logInfo(log, `[FLOW] DM X ${effectiveUrl}: ${rows.length} pesan, arah terverifikasi=${verified}`);
  return messages;
}

async function composerState(page) {
  const composer = page.locator(DM_COMPOSER_SELECTOR);
  const count = await composer.count();
  if (count !== 1) throw createCodedError("X_DM_COMPOSER_AMBIGUOUS");
  return composer.first();
}

async function composerText(composer) {
  return String(
    await composer.evaluate((node) => {
      const box = /** @type {any} */ (node);
      return box.value || box.innerText || box.textContent || "";
    }),
  );
}

/**
 * Sends a DM text on X with fail-closed PIN/restricted/recipient/composer checks,
 * reserve-before-type discipline, single submit (no retry), and post-send bubble verification.
 * @param {any} page
 * @param {string} text
 * @param {{threadUrl?: string | null, username?: string, beforeSubmit?: any, onSubmitted?: any, allowAccept?: boolean, preflightMessages?: any[] | null, log?: any}} [options]
 */
async function sendXDmText(
  page,
  text,
  {
    threadUrl = null,
    username = "",
    beforeSubmit,
    onSubmitted,
    allowAccept = false,
    preflightMessages: suppliedPreflightMessages = null,
    log = null,
  } = {},
) {
  void allowAccept;
  requireFunctions(beforeSubmit, onSubmitted);
  const message = String(text || "").trim();
  if (!message || message.length > MAX_MESSAGE_CHARS) {
    throw createCodedError("X_DM_MESSAGE_INVALID");
  }
  const expected = normalizeXUsername(username);
  if (!isValidXUsername(expected)) {
    throw createCodedError("X_DM_USERNAME_INVALID");
  }
  const normalizedThread = threadUrl ? normalizeXThreadUrl(threadUrl) : null;
  if (threadUrl && !normalizedThread) {
    throw createCodedError("X_DM_THREAD_URL_INVALID");
  }

  // Preflight without mutation: check PIN, restricted state, URL, recipient,
  // empty composer, and verified thread rows BEFORE reserving.
  await assertXDmPageState(page, { checkRestricted: true });
  if (normalizedThread && normalizeXThreadUrl(page.url()) !== normalizedThread) {
    throw createCodedError("X_DM_THREAD_MISMATCH");
  }
  if (!(await assertXDmRecipient(page, expected))) {
    throw createCodedError("X_DM_RECIPIENT_MISMATCH");
  }
  const preflightComposer = await composerState(page);
  if ((await composerText(preflightComposer)).trim()) {
    throw createCodedError("X_DM_COMPOSER_NOT_EMPTY");
  }
  const preflightMessages = Array.isArray(suppliedPreflightMessages)
    ? suppliedPreflightMessages
    : await readXDmMessages(page, {
        threadUrl: normalizedThread,
        username: expected,
        requireBottom: true,
        log,
      });
  if (preflightMessages.some((item) => !item.directionVerified)) {
    throw createCodedError(
      "X_DM_DIRECTION_UNVERIFIED",
      "Ada pesan DM X yang arahnya tidak terverifikasi; kirim diblokir.",
    );
  }

  const reserved = await beforeSubmit();
  if (!reserved) {
    throw createCodedError("X_DM_ATTEMPT_BLOCKED");
  }
  logInfo(log, "[FLOW] DM X: reservasi attempt diterima");

  try {
    await assertXDmPageState(page, { checkRestricted: true });
    if (normalizedThread && normalizeXThreadUrl(page.url()) !== normalizedThread) {
      throw createCodedError("X_DM_THREAD_MISMATCH");
    }
    if (!(await assertXDmRecipient(page, expected))) {
      throw createCodedError("X_DM_RECIPIENT_MISMATCH");
    }
    const composer = await composerState(page);
    if ((await composerText(composer)).trim()) {
      throw createCodedError("X_DM_COMPOSER_NOT_EMPTY");
    }

    await scrollXDmToBottom(page);
    if (typeof page.waitForTimeout === "function") await page.waitForTimeout(300);
    const rawBefore = await page.evaluate(X_DM_MESSAGES_JS);
    if (!Array.isArray(rawBefore)) {
      throw createCodedError("X_DM_MESSAGES_UNREADABLE");
    }
    const beforeRows = rawBefore.map((row) => ({ ...row }));
    const { messages: preTypeMessages } = mapMessageRows(
      beforeRows,
      normalizedThread || normalizeXThreadUrl(page.url()) || `${X_DM_BASE_URL}/@${expected}`,
    );
    if (preTypeMessages.some((item) => !item.directionVerified)) {
      throw createCodedError(
        "X_DM_DIRECTION_UNVERIFIED",
        "Ada pesan DM X yang arahnya tidak terverifikasi sebelum mengetik; kirim diblokir.",
      );
    }

    await composer.click();
    await page.keyboard.insertText(message);
    const typed = (await composerText(composer)).trim();
    if (typed !== message || typed.length !== message.length) {
      throw createCodedError("X_DM_COMPOSER_TEXT_MISMATCH");
    }
    logInfo(log, `[FLOW] DM X: ${message.length} char terverifikasi di composer`);

    // Single submit path: one unique enabled send button. No Enter
    // fallback — if the button is missing, ambiguous, or disabled, fail
    // closed before any submit is triggered. Never retry.
    const sendButtonLocator =
      typeof page.locator === "function" ? page.locator(DM_SEND_BUTTON_SELECTOR) : null;
    const sendButtonCount =
      sendButtonLocator && typeof sendButtonLocator.count === "function"
        ? await sendButtonLocator.count()
        : 0;
    if (sendButtonCount !== 1) {
      throw createCodedError(
        "X_DM_SEND_BUTTON_AMBIGUOUS",
        "Tombol kirim DM X tidak ditemukan atau tidak unik.",
      );
    }
    const sendButton = sendButtonLocator.first();
    if (await isButtonDisabled(sendButton)) {
      throw createCodedError("X_DM_SEND_BUTTON_DISABLED", "Tombol kirim DM X nonaktif.");
    }
    await sendButton.click();
    logInfo(log, "[FLOW] DM X: tombol kirim diklik, menunggu composer kosong");

    if (typeof page.waitForFunction === "function") {
      await page.waitForFunction(() => {
        const node = document.querySelector('[data-testid="dmComposerTextInput"]');
        return Boolean(node && !String(node.textContent || "").trim());
      });
    }

    const observedUrl = normalizeXThreadUrl(page.url());
    const finalUrl = observedUrl || normalizedThread || `${X_DM_BASE_URL}/@${expected}`;
    const urlMatches = Boolean(
      !isXLoginUrl(page.url()) &&
      !isXChallengeUrl(page.url()) &&
      (normalizedThread ? observedUrl === normalizedThread : Boolean(observedUrl)),
    );
    const recipientMatches = urlMatches && (await assertXDmRecipient(page, expected));

    let verifiedMessageId = null;
    if (urlMatches && recipientMatches) {
      const { messages: beforeMessages } = mapMessageRows(beforeRows, observedUrl);
      const beforeIds = new Set(beforeMessages.map((item) => item.messageId));
      const beforeOutgoingCount = beforeMessages.filter(
        (item) => item.text === message && item.isOutgoing && item.directionVerified,
      ).length;

      for (let attempt = 0; attempt < 6; attempt += 1) {
        if (normalizeXThreadUrl(page.url()) !== observedUrl) {
          verifiedMessageId = null;
          break;
        }
        await scrollXDmToBottom(page);
        if (typeof page.waitForTimeout === "function") await page.waitForTimeout(150);
        const rawAfter = await page.evaluate(X_DM_MESSAGES_JS);
        const afterRows = Array.isArray(rawAfter) ? rawAfter : [];
        const { messages: afterMessages } = mapMessageRows(afterRows, observedUrl);
        const afterOutgoing = afterMessages.filter(
          (item) => item.text === message && item.isOutgoing && item.directionVerified,
        );
        const newBubbles = afterOutgoing.filter((item) => !beforeIds.has(item.messageId));
        if (afterOutgoing.length > beforeOutgoingCount && newBubbles.length > 0) {
          if (
            normalizeXThreadUrl(page.url()) === observedUrl &&
            (await assertXDmRecipient(page, expected))
          ) {
            verifiedMessageId = newBubbles[newBubbles.length - 1].messageId;
          }
          break;
        }
        if (attempt < 5 && typeof page.waitForTimeout === "function") {
          await page.waitForTimeout(400);
        }
      }
    }

    const deliveryVerified = Boolean(verifiedMessageId);
    const saved = await onSubmitted(deliveryVerified);
    if (!saved) {
      throw createCodedError(
        "X_DM_SUBMIT_UNCERTAIN",
        "Pencatatan status submit DM X tidak berhasil; reservasi harus diperiksa",
      );
    }
    logInfo(log, `[FLOW] DM X: submit dicatat, terverifikasi=${deliveryVerified}`);
    return {
      status: deliveryVerified ? "submitted" : "unverified",
      threadUrl: finalUrl,
      deliveryVerified,
      messageId: verifiedMessageId,
    };
  } catch (error) {
    const code = error && /** @type {Error & {code?: string}} */ (error).code;
    if (code === "X_DM_SUBMIT_UNCERTAIN") throw error;
    const wrapped = /** @type {Error & {code?: string, cause?: unknown}} */ (
      createCodedError("X_DM_SUBMIT_UNCERTAIN")
    );
    wrapped.cause = error;
    throw wrapped;
  }
}

module.exports = {
  DM_COMPOSER_SELECTOR,
  DM_SEND_BUTTON_SELECTOR,
  DM_VIEWPORT_SELECTOR,
  assertXDmPageState,
  assertXDmRecipient,
  composerState,
  openXDmThread,
  readXDmHeaderUsername,
  readXDmInbox,
  readXDmMessages,
  scrollXDmToBottom,
  sendXDmText,
};
