const { isThreadsLoginUrl } = require("../threadsBrowser");
const {
  MAX_MESSAGE_CHARS,
  THREADS_DM_BASE_URL,
  THREADS_DM_NEW_URL,
  THREADS_DM_REQUESTS_URL,
  createCodedError,
  isValidThreadsDmUsername,
  logInfo,
  mapMessageRows,
  normalizeThreadsDmThreadUrl,
  normalizeThreadsUsername,
  sameMessageTail,
} = require("./parsers");
const {
  THREADS_DM_CLICK_ACCEPT_JS,
  THREADS_DM_FIND_ACCEPT_JS,
  THREADS_DM_FIND_TO_SEARCH_INPUT_JS,
  THREADS_DM_HEADER_JS,
  THREADS_DM_INBOX_JS,
  THREADS_DM_MESSAGES_JS,
  THREADS_DM_SCROLL_BOTTOM_JS,
  buildRecipientVerifierScript,
} = require("./domScripts");

function requireFunctions(beforeSubmit, onSubmitted) {
  if (typeof beforeSubmit !== "function" || typeof onSubmitted !== "function")
    throw new Error("THREADS_DM_CALLBACK_INVALID");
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
  return Boolean(await page.evaluate(buildRecipientVerifierScript(expected)));
}

async function readThreadsDmHeaderUsername(page) {
  const raw = await page.evaluate(THREADS_DM_HEADER_JS);
  const normalized = normalizeThreadsUsername(raw);
  return isValidThreadsDmUsername(normalized) ? normalized : null;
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
  const resolved = await page.evaluate(THREADS_DM_FIND_TO_SEARCH_INPUT_JS);
  const matchedCount = resolved && typeof resolved === "object" ? Number(resolved.count) : 0;
  const matchedIndex = resolved && typeof resolved === "object" ? Number(resolved.index) : -1;
  if (matchedCount !== 1 || !Number.isInteger(matchedIndex) || matchedIndex < 0) {
    throw createCodedError(
      matchedCount > 1 ? "THREADS_DM_SEARCH_AMBIGUOUS" : "THREADS_DM_SEARCH_NOT_FOUND",
      `Input pencarian penerima DM Threads tidak ditemukan atau tidak unik (${matchedCount}).`,
    );
  }
  const inputs = page.locator('input[placeholder="Search"]');
  const totalCount = await inputs.count();
  if (matchedIndex >= totalCount) {
    throw createCodedError(
      "THREADS_DM_SEARCH_NOT_FOUND",
      `Input pencarian penerima DM Threads tidak ditemukan (index ${matchedIndex}/${totalCount}).`,
    );
  }
  return inputs.nth(matchedIndex);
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
  const pickResult = await page.evaluate((value) => {
    const wanted = String(value || "").toLowerCase();
    const buttons = /** @type {any[]} */ ([
      ...document.querySelectorAll('button, div[role="button"]'),
    ]);
    const rawMatches = buttons.filter((el) => {
      const firstLine = (el.innerText || "").trim().split("\n")[0].trim().toLowerCase();
      return firstLine === wanted;
    });
    const matches = rawMatches.filter(
      (el) => !rawMatches.some((other) => other !== el && el.contains(other)),
    );
    if (matches.length !== 1) return { matched: matches.length, clicked: false };
    const target = matches[0];
    target.click();
    return { matched: 1, clicked: true };
  }, expected);
  const clicked =
    pickResult === true ||
    Boolean(pickResult && typeof pickResult === "object" && pickResult.clicked);
  if (!clicked) {
    const matchedCount =
      pickResult && typeof pickResult === "object" ? Number(pickResult.matched) : 0;
    if (matchedCount > 1) throw createCodedError("THREADS_DM_RECIPIENT_AMBIGUOUS");
    throw createCodedError("THREADS_DM_RECIPIENT_NOT_FOUND");
  }
  await page
    .locator('div[contenteditable="true"][role="textbox"]')
    .first()
    .waitFor({ state: "attached", timeout: 10000 });
  if (!(await assertThreadsDmRecipient(page, expected)))
    throw new Error("THREADS_DM_RECIPIENT_MISMATCH");
  logInfo(log, `[FLOW] DM Threads: percakapan @${expected} dibuka`);
  return expected;
}

async function readInboxTab(page, tabUrl, { source, emptyKey }) {
  await page.goto(tabUrl, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  await dismissOnboarding(page);
  assertDmPageReady(page);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const result = (await page.evaluate(THREADS_DM_INBOX_JS)) || {};
    const rows = Array.isArray(result.rows) ? result.rows : [];
    const empty = Boolean(result[emptyKey]);
    const resolved = [];
    for (const row of rows) {
      const href = normalizeThreadsDmThreadUrl(row.href);
      if (href && row.username) {
        resolved.push({
          href,
          username: row.username,
          preview: row.preview || "",
          source,
        });
      }
    }
    if (resolved.length || empty) return { rows: resolved, empty, resolved: true };
    await page.waitForTimeout(2000);
  }
  return { rows: [], empty: false, resolved: false };
}

async function readThreadsDmInbox(page, { log = null } = {}) {
  // Non-follower messages land in Requests, not Inbox (live-probed), so
  // sync reads both tabs and merges by canonical thread URL. Both tabs must
  // resolve (rows or their own tab-specific empty state) before returning.
  const inbox = await readInboxTab(page, THREADS_DM_BASE_URL, {
    source: "inbox",
    emptyKey: "emptyInbox",
  });
  if (!inbox.resolved) throw new Error("THREADS_DM_INBOX_UNRESOLVED");
  const requests = await readInboxTab(page, THREADS_DM_REQUESTS_URL, {
    source: "requests",
    emptyKey: "emptyRequests",
  });
  if (!requests.resolved) throw new Error("THREADS_DM_INBOX_UNRESOLVED");
  const byHref = new Map();
  for (const row of [...inbox.rows, ...requests.rows]) {
    if (!byHref.has(row.href)) byHref.set(row.href, row);
  }
  const resolved = [...byHref.values()];
  logInfo(log, `[FLOW] DM Threads inbox: ${resolved.length} thread`);
  return resolved;
}

async function scrollDmToBottom(page) {
  try {
    const res = await page.evaluate(THREADS_DM_SCROLL_BOTTOM_JS);
    if (res && typeof res === "object" && typeof res.scrollable === "boolean") {
      if (res.foundGrid === false) {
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
    if (message.includes("THREADS_DM_GRID_AMBIGUOUS")) {
      throw createCodedError("THREADS_DM_GRID_AMBIGUOUS");
    }
    // Fail closed so requireBottom: true never treats an evaluation error as
    // a confirmed bottom scroll.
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

async function evaluateThreadsMessageRows(page) {
  try {
    const result = await page.evaluate(THREADS_DM_MESSAGES_JS);
    return { ok: true, rows: Array.isArray(result) ? result : [] };
  } catch (error) {
    const message = String(error?.message || error || "");
    if (message.includes("THREADS_DM_GRID_AMBIGUOUS")) {
      throw createCodedError("THREADS_DM_GRID_AMBIGUOUS");
    }
    if (message.includes("THREADS_DM_GRID_MISSING")) {
      return { ok: false, rows: [] };
    }
    throw error;
  }
}

/**
 * Reads the thread already positioned in the page, or opens it by URL first
 * when threadUrl is given and not already active.
 * @param {any} page
 * @param {{threadUrl?: string | null, username?: string, log?: any, requireBottom?: boolean, allowMissingGrid?: boolean}} [options]
 */
async function readThreadsDmMessages(
  page,
  {
    threadUrl = null,
    username = "",
    log = null,
    requireBottom = false,
    allowMissingGrid = false,
  } = {},
) {
  let effectiveUrl = normalizeThreadsDmThreadUrl(threadUrl || page.url());
  if (threadUrl) {
    const normalized = normalizeThreadsDmThreadUrl(threadUrl);
    if (!normalized) throw new Error("THREADS_DM_THREAD_URL_INVALID");
    effectiveUrl =
      normalizeThreadsDmThreadUrl(page.url()) === normalized
        ? normalized
        : await openThreadsDmThread(page, { threadUrl: normalized });
  }
  const canTolerateMissingGrid = Boolean(
    allowMissingGrid && !requireBottom && !threadUrl && !normalizeThreadsDmThreadUrl(page.url()),
  );
  if (!effectiveUrl) {
    const expected = normalizeThreadsUsername(username);
    effectiveUrl = expected
      ? `${THREADS_DM_BASE_URL}/new/@${expected}`
      : `${THREADS_DM_BASE_URL}/new`;
  }
  // Bubbles paint after the grid frame and long threads virtualize; always
  // re-check scroll state AFTER rows mount and require two matching bottom
  // reads before treating a scrollable thread as settled.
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
  let gridMissing = false;
  for (let round = 0; round < 7; round += 1) {
    scrollState = await scrollDmToBottom(page);
    await page.waitForTimeout(round < 4 ? 400 : 1000);
    const read = await evaluateThreadsMessageRows(page);
    if (!read.ok) {
      gridMissing = true;
      if (canTolerateMissingGrid && round >= 1) break;
      continue;
    }
    gridMissing = false;
    rows = read.rows;
    const postMountScroll = await scrollDmToBottom(page);
    scrollState = postMountScroll;
    if (!postMountScroll.ok) continue;
    if (!rows.length) {
      if (round < 2) continue;
      if (postMountScroll.scrollable || !postMountScroll.atBottom) continue;
      await page.waitForTimeout(250);
      const confirmRead = await evaluateThreadsMessageRows(page);
      if (!confirmRead.ok) {
        gridMissing = true;
        continue;
      }
      const confirmScroll = await scrollDmToBottom(page);
      scrollState = confirmScroll;
      if (
        confirmScroll.ok &&
        !confirmScroll.scrollable &&
        confirmScroll.atBottom &&
        confirmRead.rows.length === 0
      ) {
        rows = [];
        settled = true;
        break;
      }
      rows = confirmRead.rows;
      continue;
    }
    if (!postMountScroll.scrollable && !requireBottom) {
      settled = true;
      break;
    }
    // If rows were read before the pane reached bottom (late mount or lazy
    // scrollHeight growth), loop so the next round reads freshly at bottom.
    if (!postMountScroll.atBottom || !postMountScroll.wasAtBottom || postMountScroll.moved) {
      continue;
    }
    await page.waitForTimeout(250);
    const confirmRead = await evaluateThreadsMessageRows(page);
    if (!confirmRead.ok) {
      gridMissing = true;
      continue;
    }
    const confirmedRows = confirmRead.rows;
    const confirmScroll = await scrollDmToBottom(page);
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
  if (gridMissing && !canTolerateMissingGrid) {
    throw createCodedError("THREADS_DM_GRID_MISSING");
  }
  if (requireBottom && (!scrollState.ok || !scrollState.atBottom || !settled)) {
    throw createCodedError("THREADS_DM_SCROLL_NOT_BOTTOM");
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

async function countScopedAcceptButtons(page) {
  const count = await page.evaluate(THREADS_DM_FIND_ACCEPT_JS);
  return Number.isInteger(count) ? count : 0;
}

async function clickScopedAcceptButton(page) {
  return Boolean(await page.evaluate(THREADS_DM_CLICK_ACCEPT_JS));
}

async function composerText(composer) {
  return String(
    await composer.evaluate((node) => {
      const box = /** @type {any} */ (node);
      return box.value || box.innerText || "";
    }),
  );
}

async function preflightComposerState(page, { allowAccept = true } = {}) {
  const composer = page.locator('div[contenteditable="true"][role="textbox"]');
  const count = await composer.count();
  if (count === 1) {
    const box = composer.first();
    if ((await composerText(box)).trim()) throw new Error("THREADS_DM_COMPOSER_NOT_EMPTY");
    return { acceptPending: false };
  }
  if (count === 0 && allowAccept) {
    const acceptCount = await countScopedAcceptButtons(page);
    if (acceptCount === 1) return { acceptPending: true };
  }
  throw new Error("THREADS_DM_COMPOSER_AMBIGUOUS");
}

// A conversation still sitting in Requests has no composer until its
// request is accepted (live-probed: only Block/Delete/Accept). Accepting
// uses a strictly pane-scoped button and is only allowed when allowAccept
// is true; anything else stays ambiguous. If Accept is attempted/clicked
// but the composer still does not appear, throw THREADS_DM_ACCEPT_FAILED
// (nothing was typed) so the caller can release the reservation.
async function ensureComposerState(page, { allowAccept = true, log = null } = {}) {
  const composer = page.locator('div[contenteditable="true"][role="textbox"]');
  let count = await composer.count();
  if (count === 0 && allowAccept) {
    const acceptCount = await countScopedAcceptButtons(page);
    if (acceptCount === 1) {
      logInfo(log, "[FLOW] DM Threads: terima message request sebelum membalas");
      const clicked = await clickScopedAcceptButton(page);
      if (!clicked) throw createCodedError("THREADS_DM_ACCEPT_FAILED");
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await page.waitForTimeout(500);
        count = await composer.count();
        if (count === 1) break;
        if (count > 1) throw createCodedError("THREADS_DM_ACCEPT_FAILED");
      }
      if (count !== 1) throw createCodedError("THREADS_DM_ACCEPT_FAILED");
    }
  }
  if (count !== 1) throw new Error("THREADS_DM_COMPOSER_AMBIGUOUS");
  return composer.first();
}

/**
 * Sends text in the conversation already open on the page. Callers position
 * the page first (openThreadsDmThread or openThreadsDmByUsername) and pass
 * the expected username (required) and optionally threadUrl for URL binding.
 * @param {any} page
 * @param {string} text
 * @param {{threadUrl?: string | null, username?: string, beforeSubmit?: any, onSubmitted?: any, allowAccept?: boolean, log?: any}} [options]
 */
async function sendThreadsDmText(
  page,
  text,
  {
    threadUrl = null,
    username = "",
    beforeSubmit,
    onSubmitted,
    allowAccept = true,
    log = null,
  } = {},
) {
  requireFunctions(beforeSubmit, onSubmitted);
  const message = String(text || "").trim();
  if (!message || message.length > MAX_MESSAGE_CHARS) throw new Error("THREADS_DM_MESSAGE_INVALID");
  const expected = normalizeThreadsUsername(username);
  if (!isValidThreadsDmUsername(expected)) throw new Error("THREADS_DM_USERNAME_INVALID");
  const normalizedThread = threadUrl ? normalizeThreadsDmThreadUrl(threadUrl) : null;
  if (threadUrl && !normalizedThread) throw new Error("THREADS_DM_THREAD_URL_INVALID");

  // Preflight without mutation: never click Accept before beforeSubmit() succeeds.
  assertDmPageReady(page);
  if (normalizedThread && normalizeThreadsDmThreadUrl(page.url()) !== normalizedThread)
    throw new Error("THREADS_DM_THREAD_MISMATCH");
  if (!(await assertThreadsDmRecipient(page, expected)))
    throw new Error("THREADS_DM_RECIPIENT_MISMATCH");
  const { acceptPending } = await preflightComposerState(page, { allowAccept });

  const reserved = await beforeSubmit();
  if (!reserved) throw new Error("THREADS_DM_ATTEMPT_BLOCKED");
  logInfo(log, "[FLOW] DM Threads: reservasi attempt diterima");

  try {
    assertDmPageReady(page);
    if (normalizedThread && normalizeThreadsDmThreadUrl(page.url()) !== normalizedThread)
      throw new Error("THREADS_DM_THREAD_MISMATCH");
    if (!(await assertThreadsDmRecipient(page, expected)))
      throw new Error("THREADS_DM_RECIPIENT_MISMATCH");

    let composer;
    if (acceptPending) {
      composer = await ensureComposerState(page, { allowAccept, log });
      assertDmPageReady(page);
      if (normalizedThread && normalizeThreadsDmThreadUrl(page.url()) !== normalizedThread)
        throw new Error("THREADS_DM_THREAD_MISMATCH");
      if (!(await assertThreadsDmRecipient(page, expected)))
        throw new Error("THREADS_DM_RECIPIENT_MISMATCH");
      composer = await composerState(page);
    } else {
      composer = await composerState(page);
    }
    if ((await composerText(composer)).trim()) throw new Error("THREADS_DM_COMPOSER_NOT_EMPTY");

    // Snapshot messages after any Accept and before typing so post-send
    // verification proves a NEW outgoing bubble appeared rather than matching
    // an older identical bubble.
    const isNewThread = !normalizedThread;
    const isBrandNewBeforeEnter = isNewThread && !normalizeThreadsDmThreadUrl(page.url());
    await scrollDmToBottom(page);
    await page.waitForTimeout(500);
    let beforeRead = await evaluateThreadsMessageRows(page);
    if (!beforeRead.ok && !isBrandNewBeforeEnter) {
      for (let retry = 0; retry < 2 && !beforeRead.ok; retry += 1) {
        await page.waitForTimeout(300);
        await scrollDmToBottom(page);
        beforeRead = await evaluateThreadsMessageRows(page);
      }
      if (!beforeRead.ok) {
        throw createCodedError("THREADS_DM_GRID_MISSING");
      }
    }
    const beforeRows = beforeRead.ok ? beforeRead.rows.map((row) => ({ ...row })) : [];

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
    for (
      let attempt = 0;
      attempt < 10 && !normalizedThread && !normalizeThreadsDmThreadUrl(page.url());
      attempt += 1
    ) {
      await page.waitForTimeout(500);
    }

    const observedUrl = normalizeThreadsDmThreadUrl(page.url());
    const finalUrl = observedUrl || normalizedThread || `${THREADS_DM_BASE_URL}/new/@${expected}`;
    const urlMatches = Boolean(
      !isThreadsLoginUrl(page.url()) &&
      (normalizedThread ? observedUrl === normalizedThread : Boolean(observedUrl)),
    );
    let recipientMatches = false;
    if (urlMatches) {
      try {
        recipientMatches = await assertThreadsDmRecipient(page, expected);
      } catch (_recipientErr) {
        recipientMatches = false;
      }
    }

    const EXISTING_THREAD_HYDRATION_ATTEMPTS = 2;
    let verifiedMessageId = null;
    if (urlMatches && recipientMatches) {
      const { messages: beforeMessages } = mapMessageRows(beforeRows, observedUrl);
      const beforeIds = new Set(beforeMessages.map((item) => item.messageId));
      const beforeOutgoingCount = beforeMessages.filter(
        (item) => item.text === message && item.isOutgoing && item.directionVerified,
      ).length;

      for (let attempt = 0; attempt < 6; attempt += 1) {
        if (normalizeThreadsDmThreadUrl(page.url()) !== observedUrl) {
          verifiedMessageId = null;
          break;
        }
        let afterRead;
        try {
          await scrollDmToBottom(page);
          await page.waitForTimeout(150);
          afterRead = await evaluateThreadsMessageRows(page);
        } catch (pollError) {
          const pollCode = String(pollError?.code || pollError?.message || "");
          if (pollCode.includes("THREADS_DM_GRID_AMBIGUOUS")) {
            verifiedMessageId = null;
            break;
          }
          throw pollError;
        }
        if (!afterRead.ok) {
          if (!isNewThread && attempt + 1 >= EXISTING_THREAD_HYDRATION_ATTEMPTS) {
            verifiedMessageId = null;
            break;
          }
          if (attempt < 5) await page.waitForTimeout(500);
          continue;
        }
        const afterRows = afterRead.rows;
        const { messages: afterMessages } = mapMessageRows(afterRows, observedUrl);
        const afterOutgoing = afterMessages.filter(
          (item) => item.text === message && item.isOutgoing && item.directionVerified,
        );
        const newBubbles = afterOutgoing.filter((item) => !beforeIds.has(item.messageId));
        if (afterOutgoing.length > beforeOutgoingCount && newBubbles.length > 0) {
          let recipientStillMatches = false;
          if (normalizeThreadsDmThreadUrl(page.url()) === observedUrl) {
            try {
              recipientStillMatches = await assertThreadsDmRecipient(page, expected);
            } catch (_recipientErr) {
              recipientStillMatches = false;
            }
          }
          if (recipientStillMatches) {
            verifiedMessageId = newBubbles[newBubbles.length - 1].messageId;
          }
          break;
        }
        if (attempt < 5) await page.waitForTimeout(500);
      }
    }

    const deliveryVerified = Boolean(verifiedMessageId);
    const messageId = deliveryVerified ? verifiedMessageId : null;
    const saved = await onSubmitted(deliveryVerified);
    if (!saved) {
      const error = /** @type {Error & {code?: string}} */ (
        new Error("Pencatatan status submit tidak berhasil; reservasi harus diperiksa")
      );
      error.code = "THREADS_DM_SUBMIT_UNCERTAIN";
      throw error;
    }
    logInfo(log, `[FLOW] DM Threads: submit dicatat, terverifikasi=${deliveryVerified}`);
    return {
      status: deliveryVerified ? "submitted" : "unverified",
      threadUrl: finalUrl,
      deliveryVerified,
      messageId,
    };
  } catch (error) {
    const code = error && /** @type {Error & {code?: string}} */ (error).code;
    if (code === "THREADS_DM_SUBMIT_UNCERTAIN" || code === "THREADS_DM_ACCEPT_FAILED") {
      throw error;
    }
    const wrapped = /** @type {Error & {code?: string, cause?: unknown}} */ (
      new Error("THREADS_DM_SUBMIT_UNCERTAIN")
    );
    wrapped.code = "THREADS_DM_SUBMIT_UNCERTAIN";
    wrapped.cause = error;
    throw wrapped;
  }
}

module.exports = {
  assertThreadsDmRecipient,
  composerState,
  ensureComposerState,
  openThreadsDmByUsername,
  openThreadsDmThread,
  readThreadsDmHeaderUsername,
  readThreadsDmInbox,
  readThreadsDmMessages,
  scrollDmToBottom,
  sendThreadsDmText,
};
