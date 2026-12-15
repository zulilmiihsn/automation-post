const path = require("node:path");
const { SELECTORS, X_SEARCH_TWEETS_JS } = require("./domScripts");
const {
  assertXAuthenticated,
  assertXPageReady,
  findMatchingTweetUrlOnPage,
  isButtonDisabled,
  logInfo,
  readEditableText,
  waitForUniqueComposer,
} = require("./session");
const {
  MAX_X_POST_CHARS,
  X_COMPOSE_URL,
  createCodedError,
  isValidXUsername,
  isXLoginUrl,
  isXUrl,
  normalizeXPostUrl,
  normalizeXUsername,
  scoreXBuyerIntent,
} = require("./urls");

const VERIFY_TIMEOUT_MS = 15_000;

/**
 * @param {any} page
 * @param {{ initialUrls?: string[], errorCode?: string }} [options]
 */
async function collectBaselineTweetUrls(
  page,
  { initialUrls = [], errorCode = "X_BASELINE_UNREADABLE" } = {},
) {
  const baselineUrls = new Set(initialUrls.filter(Boolean));
  if (!page || typeof page.evaluate !== "function") {
    const err = /** @type {Error & { code?: string, submitted?: boolean }} */ (
      createCodedError(
        errorCode,
        `${errorCode}: Baseline tweet X tidak dapat dibaca sebelum submit.`,
      )
    );
    err.submitted = false;
    throw err;
  }
  let existingRows;
  try {
    existingRows = await page.evaluate(X_SEARCH_TWEETS_JS);
  } catch (error) {
    const wrapped = /** @type {Error & { code?: string, cause?: unknown, submitted?: boolean }} */ (
      createCodedError(
        errorCode,
        `${errorCode}: Gagal membaca baseline tweet X sebelum submit: ${error?.message || String(error)}`,
      )
    );
    wrapped.cause = error;
    wrapped.submitted = false;
    throw wrapped;
  }
  if (!Array.isArray(existingRows)) {
    const err = /** @type {Error & { code?: string, submitted?: boolean }} */ (
      createCodedError(
        errorCode,
        `${errorCode}: Format baseline tweet X tidak valid sebelum submit.`,
      )
    );
    err.submitted = false;
    throw err;
  }
  for (const row of existingRows) {
    const existingUrl = normalizeXPostUrl(row?.href);
    if (existingUrl) baselineUrls.add(existingUrl);
  }
  return baselineUrls;
}

/**
 * Publishes a post on X. Never retries after clicking submit.
 * @param {any} page
 * @param {{text?: string, imagePath?: string | null, username?: string, beforeSubmit?: any, onSubmitted?: any, log?: any}} [options]
 */
async function publishXPost(
  page,
  {
    text,
    imagePath = null,
    username = "",
    beforeSubmit = null,
    onSubmitted = null,
    log = null,
  } = {},
) {
  const message = String(text || "").trim();
  if (!message || message.length > MAX_X_POST_CHARS) {
    throw createCodedError(
      "X_POST_TEXT_INVALID",
      `Teks postingan X wajib 1-${MAX_X_POST_CHARS} karakter.`,
    );
  }
  const normalizedUsername = username ? normalizeXUsername(username) : "";
  if (username && !isValidXUsername(normalizedUsername)) {
    throw createCodedError("X_USERNAME_INVALID", "Username X tidak valid.");
  }

  await assertXAuthenticated(page, log);
  const preNavUrl = typeof page?.url === "function" ? page.url() : "";
  const preNavBaseline =
    isXUrl(preNavUrl) && !isXLoginUrl(preNavUrl)
      ? await collectBaselineTweetUrls(page, { errorCode: "X_POST_BASELINE_UNREADABLE" })
      : new Set();
  logInfo(log, `[FLOW] X publish: buka ${X_COMPOSE_URL}`);
  await page.goto(X_COMPOSE_URL, { waitUntil: "domcontentloaded" });
  await assertXPageReady(page);

  const composer = await waitForUniqueComposer(page);
  if ((await readEditableText(composer)).trim()) {
    throw createCodedError(
      "X_COMPOSER_NOT_EMPTY",
      "Composer X tidak kosong sebelum mengetik; submit dibatalkan.",
    );
  }

  const baselineUrls = await collectBaselineTweetUrls(page, {
    initialUrls: Array.from(preNavBaseline),
    errorCode: "X_POST_BASELINE_UNREADABLE",
  });

  if (typeof beforeSubmit === "function") {
    const reserved = await beforeSubmit();
    if (!reserved) {
      throw createCodedError("X_POST_ATTEMPT_BLOCKED", "Reservasi submit posting X ditolak.");
    }
    logInfo(log, "[FLOW] X publish: reservasi attempt diterima");
  }

  let submitTriggered = false;
  try {
    if (imagePath) {
      const fileInput = page.locator(SELECTORS.fileInput);
      let attempts = 0;
      for (; attempts < 5 && (await fileInput.count()) === 0; attempts += 1) {
        if (typeof page.waitForTimeout === "function") await page.waitForTimeout(500);
        else break;
      }
      if ((await fileInput.count()) === 0) {
        throw createCodedError("X_FILE_INPUT_NOT_FOUND", "Input media X tidak ditemukan.");
      }
      await fileInput.first().setInputFiles(path.resolve(String(imagePath)));
      if (typeof page.waitForTimeout === "function") await page.waitForTimeout(1000);
      logInfo(log, "[FLOW] X publish: gambar terlampir");
    }

    await composer.click();
    await page.keyboard.insertText(message);
    const typed = (await readEditableText(composer)).trim();
    if (typed !== message) {
      throw createCodedError(
        "X_COMPOSER_TEXT_MISMATCH",
        "Teks di composer X tidak cocok setelah diketik; submit dibatalkan.",
      );
    }
    logInfo(log, `[FLOW] X publish: ${message.length} char terverifikasi di composer`);

    const submitLocator = page.locator(SELECTORS.tweetButton);
    if ((await submitLocator.count()) !== 1) {
      throw createCodedError(
        "X_SUBMIT_BUTTON_AMBIGUOUS",
        "Tombol kirim posting X tidak ditemukan atau tidak unik.",
      );
    }
    const submitButton = submitLocator.first();
    if (await isButtonDisabled(submitButton)) {
      throw createCodedError("X_SUBMIT_BUTTON_DISABLED", "Tombol kirim posting X nonaktif.");
    }

    submitTriggered = true;
    await submitButton.click();
    logInfo(log, "[FLOW] X publish: tombol Post diklik, menunggu konfirmasi");

    let postUrl = null;
    let delivered = false;
    const deadline = Date.now() + VERIFY_TIMEOUT_MS;
    for (let poll = 0; poll < 8 && Date.now() <= deadline; poll += 1) {
      const matchedUrl = await findMatchingTweetUrlOnPage(page, message, {
        excludeUrls: baselineUrls,
        username: normalizedUsername,
      });
      if (matchedUrl) {
        postUrl = matchedUrl;
        delivered = true;
        break;
      }

      const remainingComposers = await page
        .locator(SELECTORS.composer)
        .count()
        .catch(() => 0);
      if (remainingComposers === 0) {
        delivered = true;
      } else if (remainingComposers === 1) {
        const currentText = (
          await readEditableText(page.locator(SELECTORS.composer).first()).catch(() => "")
        ).trim();
        if (!currentText) {
          delivered = true;
        }
      }
      if (typeof page.waitForTimeout === "function") await page.waitForTimeout(500);
      else break;
    }

    const deliveryVerified = Boolean(postUrl);
    if (typeof onSubmitted === "function") {
      const saved = await onSubmitted(deliveryVerified);
      if (!saved) {
        throw createCodedError(
          "X_POST_SUBMIT_UNCERTAIN",
          "Pencatatan status submit posting X tidak berhasil.",
        );
      }
    }
    logInfo(
      log,
      `[FLOW] X publish selesai: delivered=${delivered} verified=${deliveryVerified} url=${postUrl || "-"}`,
    );
    return { delivered, deliveryVerified, postUrl };
  } catch (error) {
    const code = error && /** @type {Error & {code?: string}} */ (error).code;
    if (code === "X_POST_SUBMIT_UNCERTAIN") throw error;
    if (submitTriggered) {
      const wrapped = /** @type {Error & {code?: string, cause?: unknown}} */ (
        createCodedError("X_POST_SUBMIT_UNCERTAIN")
      );
      wrapped.cause = error;
      throw wrapped;
    }
    throw error;
  }
}

/**
 * Searches live X posts for buyer intent.
 * @param {any} page
 * @param {{query?: string, limit?: number, ownUsername?: string, log?: any}} [options]
 */
async function searchXBuyerPosts(
  page,
  { query = "", limit = 20, ownUsername = "", log = null } = {},
) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) {
    throw createCodedError("X_SEARCH_QUERY_INVALID", "Query pencarian X wajib diisi.");
  }
  const parsedLimit = Number(limit);
  const safeLimit =
    Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(Math.trunc(parsedLimit), 50) : 20;
  const normalizedOwn = normalizeXUsername(ownUsername);

  const searchUrl = `https://x.com/search?q=${encodeURIComponent(cleanQuery)}&f=live`;
  logInfo(log, `[FLOW] X search: buka ${searchUrl}`);
  await page.goto(searchUrl, { waitUntil: "domcontentloaded" });
  await assertXPageReady(page);

  const articleLocator = page.locator(SELECTORS.tweetArticle);
  const firstArticle = typeof articleLocator?.first === "function" ? articleLocator.first() : null;
  if (firstArticle && typeof firstArticle.waitFor === "function") {
    await firstArticle.waitFor({ state: "attached", timeout: 8000 }).catch(() => {});
  }
  if (typeof page.waitForTimeout === "function") await page.waitForTimeout(800);

  const rawRows = (await page.evaluate(X_SEARCH_TWEETS_JS)) || [];
  const seenUrls = new Set();
  const results = [];
  for (const row of Array.isArray(rawRows) ? rawRows : []) {
    const postUrl = normalizeXPostUrl(row?.href);
    if (!postUrl || seenUrls.has(postUrl)) continue;
    const urlMatch = postUrl.match(/^https:\/\/x\.com\/([a-z0-9_]{1,15})\/status\/\d+$/i);
    const author = normalizeXUsername(row?.author || (urlMatch ? urlMatch[1] : ""));
    if (!author || !isValidXUsername(author)) continue;
    if (normalizedOwn && author === normalizedOwn) continue;
    const text = String(row?.text || "").trim();
    if (!text) continue;
    seenUrls.add(postUrl);
    const { buyerScore, matchedKeywords } = scoreXBuyerIntent(text, cleanQuery);
    results.push({
      postUrl,
      author,
      text,
      matchedKeywords,
      buyerScore,
    });
  }

  results.sort((a, b) => b.buyerScore - a.buyerScore);
  const sliced = results.slice(0, safeLimit);
  logInfo(log, `[FLOW] X search "${cleanQuery}": ${sliced.length} hasil`);
  return sliced;
}

/**
 * Replies to an X post with fail-closed URL binding and reserve-before-type guarantees.
 * Never retries once submit is clicked.
 * @param {any} page
 * @param {{postUrl?: string, text?: string, username?: string, beforeSubmit?: any, onSubmitted?: any, log?: any}} [options]
 */
async function replyToXPost(
  page,
  { postUrl = "", text = "", username = "", beforeSubmit, onSubmitted, log = null } = {},
) {
  if (typeof beforeSubmit !== "function" || typeof onSubmitted !== "function") {
    throw createCodedError("X_REPLY_CALLBACK_INVALID");
  }
  const canonicalPostUrl = normalizeXPostUrl(postUrl);
  if (!canonicalPostUrl) {
    throw createCodedError("X_POST_URL_INVALID", "URL postingan X tidak valid.");
  }
  const message = String(text || "").trim();
  if (!message || message.length > MAX_X_POST_CHARS) {
    throw createCodedError(
      "X_REPLY_TEXT_INVALID",
      `Teks balasan X wajib 1-${MAX_X_POST_CHARS} karakter.`,
    );
  }
  const normalizedUsername = username ? normalizeXUsername(username) : "";
  if (username && !isValidXUsername(normalizedUsername)) {
    throw createCodedError("X_USERNAME_INVALID", "Username X tidak valid.");
  }

  logInfo(log, `[FLOW] X reply: buka ${canonicalPostUrl}`);
  await page.goto(canonicalPostUrl, { waitUntil: "domcontentloaded" });
  await assertXPageReady(page);

  if (normalizeXPostUrl(typeof page.url === "function" ? page.url() : "") !== canonicalPostUrl) {
    throw createCodedError(
      "X_REPLY_URL_MISMATCH",
      "URL halaman X tidak cocok dengan target balasan.",
    );
  }

  const preflightComposer = await waitForUniqueComposer(page);
  if ((await readEditableText(preflightComposer)).trim()) {
    throw createCodedError(
      "X_COMPOSER_NOT_EMPTY",
      "Composer balasan X tidak kosong sebelum mengetik.",
    );
  }

  const baselineUrls = await collectBaselineTweetUrls(page, {
    initialUrls: [canonicalPostUrl],
    errorCode: "X_REPLY_BASELINE_UNREADABLE",
  });

  const reserved = await beforeSubmit();
  if (!reserved) {
    throw createCodedError("X_REPLY_ATTEMPT_BLOCKED", "Reservasi balasan X ditolak.");
  }
  logInfo(log, "[FLOW] X reply: reservasi attempt diterima");

  let submitTriggered = false;
  try {
    await assertXPageReady(page);
    if (normalizeXPostUrl(typeof page.url === "function" ? page.url() : "") !== canonicalPostUrl) {
      throw createCodedError("X_REPLY_URL_MISMATCH");
    }

    const composer = await waitForUniqueComposer(page);
    if ((await readEditableText(composer)).trim()) {
      throw createCodedError("X_COMPOSER_NOT_EMPTY");
    }

    await composer.click();
    await page.keyboard.insertText(message);
    const typed = (await readEditableText(composer)).trim();
    if (typed !== message) {
      throw createCodedError("X_COMPOSER_TEXT_MISMATCH");
    }
    logInfo(log, `[FLOW] X reply: ${message.length} char terverifikasi di composer`);

    // Single submit path for replies: the inline reply button only.
    const inlineLocator = page.locator(SELECTORS.tweetButtonInline);
    const inlineCount =
      typeof inlineLocator?.count === "function" ? await inlineLocator.count() : 0;

    if (inlineCount !== 1) {
      throw createCodedError(
        "X_SUBMIT_BUTTON_AMBIGUOUS",
        "Tombol kirim balasan X tidak ditemukan atau tidak unik.",
      );
    }
    const submitButton = inlineLocator.first();

    if (await isButtonDisabled(submitButton)) {
      throw createCodedError("X_SUBMIT_BUTTON_DISABLED", "Tombol kirim balasan X nonaktif.");
    }

    submitTriggered = true;
    await submitButton.click();
    logInfo(log, "[FLOW] X reply: tombol Reply diklik, menunggu konfirmasi");

    let delivered = false;
    let replyUrl = null;
    const deadline = Date.now() + VERIFY_TIMEOUT_MS;
    for (let poll = 0; poll < 8 && Date.now() <= deadline; poll += 1) {
      const matchedUrl = await findMatchingTweetUrlOnPage(page, message, {
        excludeUrls: baselineUrls,
        username: normalizedUsername,
      });
      if (matchedUrl) {
        delivered = true;
        replyUrl = matchedUrl;
        break;
      }

      const composerCount = await page
        .locator(SELECTORS.composer)
        .count()
        .catch(() => 0);
      if (composerCount === 1) {
        const remaining = (
          await readEditableText(page.locator(SELECTORS.composer).first()).catch(() => "")
        ).trim();
        if (!remaining) {
          delivered = true;
        }
      }
      if (typeof page.waitForTimeout === "function") await page.waitForTimeout(500);
      else break;
    }

    const deliveryVerified = Boolean(replyUrl);
    const saved = await onSubmitted(deliveryVerified, { replyUrl });
    if (!saved) {
      throw createCodedError(
        "X_REPLY_SUBMIT_UNCERTAIN",
        "Pencatatan status submit balasan X tidak berhasil; reservasi harus diperiksa.",
      );
    }
    logInfo(
      log,
      `[FLOW] X reply selesai: delivered=${delivered} verified=${deliveryVerified} url=${replyUrl || "-"}`,
    );
    return { delivered, deliveryVerified, replyUrl };
  } catch (error) {
    const code = error && /** @type {Error & {code?: string}} */ (error).code;
    if (code === "X_REPLY_SUBMIT_UNCERTAIN") throw error;
    const wrapped = /** @type {Error & {code?: string, cause?: unknown}} */ (
      createCodedError("X_REPLY_SUBMIT_UNCERTAIN")
    );
    wrapped.cause = error;
    if (!submitTriggered && code) {
      wrapped.message = `X_REPLY_SUBMIT_UNCERTAIN (${code})`;
    }
    throw wrapped;
  }
}

module.exports = {
  publishXPost,
  replyToXPost,
  searchXBuyerPosts,
};
