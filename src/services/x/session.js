const path = require("node:path");
const BrowserManager = require("../../core/browserManager");
const { saveProfileAvatarFromPage } = require("../../utils/profileAvatar");
const { SELECTORS, X_PAGE_STATE_JS, X_SEARCH_TWEETS_JS } = require("./domScripts");
const {
  RESERVED_X_PATHS,
  X_HOME_URL,
  X_LOGIN_URL,
  createCodedError,
  isValidXUsername,
  isXChallengeUrl,
  isXLoginUrl,
  isXUrl,
  normalizeXPostUrl,
  normalizeXUsername,
} = require("./urls");

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

function logInfo(log, message) {
  if (log && typeof log.info === "function") log.info(message);
}

async function readPageStateSafe(page) {
  if (!page || typeof page.evaluate !== "function") {
    return { challengeRequired: true, loginRequired: true };
  }
  try {
    const state = await page.evaluate(X_PAGE_STATE_JS);
    if (!state || typeof state !== "object") {
      return { challengeRequired: true, loginRequired: true };
    }
    return {
      challengeRequired: Boolean(state.challengeRequired),
      loginRequired: Boolean(state.loginRequired),
    };
  } catch (_error) {
    return { challengeRequired: true, loginRequired: true };
  }
}

async function assertXPageReady(page) {
  const currentUrl = typeof page?.url === "function" ? page.url() : "";
  if (isXChallengeUrl(currentUrl)) {
    throw createCodedError(
      "X_CHALLENGE_REQUIRED",
      "X_CHALLENGE_REQUIRED: Halaman verifikasi/challenge X terdeteksi; dihentikan.",
    );
  }
  if (isXLoginUrl(currentUrl)) {
    throw createCodedError("X_LOGIN_REQUIRED", "X_LOGIN_REQUIRED: Sesi login X diperlukan.");
  }
  const domState = await readPageStateSafe(page);
  if (domState.challengeRequired) {
    throw createCodedError(
      "X_CHALLENGE_REQUIRED",
      "X_CHALLENGE_REQUIRED: Challenge/verifikasi DOM X terdeteksi; dihentikan.",
    );
  }
  if (domState.loginRequired) {
    throw createCodedError("X_LOGIN_REQUIRED", "X_LOGIN_REQUIRED: Layar login X terdeteksi.");
  }
}

function isXHomeUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    return isXUrl(url.toString()) && url.pathname.replace(/\/+$/, "") === "/home";
  } catch {
    return false;
  }
}

/**
 * @param {any} page
 * @param {(probe: {status: number, finalUrl: string, pageUrl: string, hasAuthCookie?: boolean | null}) => void} [onProbe]
 */
async function isXLoggedIn(page, onProbe = null) {
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) return false;
  const pageUrl = typeof page.url === "function" ? page.url() : "";
  if (isXLoginUrl(pageUrl) || isXChallengeUrl(pageUrl)) {
    if (typeof onProbe === "function") {
      onProbe({ status: 0, finalUrl: "", pageUrl, hasAuthCookie: null });
    }
    return false;
  }
  try {
    const context = typeof page.context === "function" ? page.context() : null;
    let hasAuthCookie = null;
    if (context && typeof context.cookies === "function") {
      const cookies = await context
        .cookies(["https://x.com", "https://twitter.com"])
        .catch(() => []);
      hasAuthCookie = Array.isArray(cookies)
        ? cookies.some(
            (cookie) =>
              cookie &&
              cookie.name === "auth_token" &&
              typeof cookie.value === "string" &&
              cookie.value.trim().length > 0,
          )
        : false;
      if (!hasAuthCookie) {
        if (typeof onProbe === "function") {
          onProbe({ status: 0, finalUrl: "", pageUrl, hasAuthCookie: false });
        }
        return false;
      }
    }

    const request = context?.request || null;
    if (!request || typeof request.get !== "function") {
      if (typeof onProbe === "function") {
        onProbe({ status: 0, finalUrl: "", pageUrl, hasAuthCookie });
      }
      return false;
    }
    const response = await request.get(X_HOME_URL, {
      failOnStatusCode: false,
      maxRedirects: 5,
      timeout: 15_000,
    });
    const status = response ? response.status() : 0;
    const finalUrl = response ? response.url() : "";
    // Unauthenticated X returns HTTP 200 after redirecting /home -> https://x.com/.
    // Require /home to stay on /home (never root landing, login, or challenge).
    const loggedIn =
      status >= 200 &&
      status < 400 &&
      isXHomeUrl(finalUrl) &&
      !isXLoginUrl(finalUrl) &&
      !isXChallengeUrl(finalUrl) &&
      !isXChallengeUrl(pageUrl);
    if (typeof onProbe === "function") {
      onProbe({ status, finalUrl, pageUrl, hasAuthCookie });
    }
    return loggedIn;
  } catch (_error) {
    if (typeof onProbe === "function") {
      onProbe({ status: 0, finalUrl: "", pageUrl, hasAuthCookie: null });
    }
    return false;
  }
}

async function assertXAuthenticated(page, log = null) {
  const currentUrl = typeof page?.url === "function" ? page.url() : "";
  if (isXChallengeUrl(currentUrl)) {
    throw createCodedError(
      "X_CHALLENGE_REQUIRED",
      "X_CHALLENGE_REQUIRED: Halaman challenge X terdeteksi; dihentikan.",
    );
  }
  let probedFinalUrl = "";
  const probe = (info) => {
    probedFinalUrl = info.finalUrl || "";
    if (log) {
      logInfo(
        log,
        `[FLOW] X login probe: HTTP ${info.status} final=${info.finalUrl || "-"} halaman=${info.pageUrl || "-"}`,
      );
    }
  };
  const loggedIn = await isXLoggedIn(page, probe);
  if (isXChallengeUrl(probedFinalUrl)) {
    throw createCodedError(
      "X_CHALLENGE_REQUIRED",
      "X_CHALLENGE_REQUIRED: Redirect ke challenge X terdeteksi; dihentikan.",
    );
  }
  if (!loggedIn) {
    throw createCodedError("X_LOGIN_REQUIRED", "X_LOGIN_REQUIRED: Sesi X tidak valid.");
  }
}

/**
 * Reads signed-in username strictly from [data-testid="AppTabBar_Profile_Link"].
 * Fails closed if missing, reserved, or ambiguous.
 * @param {any} page
 * @param {any} [log]
 */
async function getXUsername(page, log = null) {
  const currentUrl = typeof page?.url === "function" ? page.url() : "";
  if (isXChallengeUrl(currentUrl)) {
    throw createCodedError("X_CHALLENGE_REQUIRED", "X_CHALLENGE_REQUIRED: Challenge X terdeteksi.");
  }
  if (!isXUrl(currentUrl) || isXLoginUrl(currentUrl)) {
    logInfo(log, "[FLOW] X username: buka /home");
    await page.goto(X_HOME_URL, { waitUntil: "domcontentloaded" });
  }
  await assertXPageReady(page);

  let candidates = [];
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const profileLocator = page.locator(SELECTORS.profileLink);
    let hrefs = [];
    if (profileLocator && typeof profileLocator.evaluateAll === "function") {
      hrefs = await profileLocator
        .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href") || ""))
        .catch(() => []);
    } else if (profileLocator && typeof profileLocator.first === "function") {
      const first = profileLocator.first();
      const count = typeof first.count === "function" ? await first.count().catch(() => 0) : 0;
      if (count > 0 && typeof first.getAttribute === "function") {
        const href = await first.getAttribute("href").catch(() => "");
        if (href) hrefs = [href];
      }
    }
    candidates = [
      ...new Set(
        hrefs
          .map((href) => {
            const match = String(href || "")
              .trim()
              .match(/^\/([A-Za-z0-9_]{1,15})\/?$/);
            if (!match) return null;
            const candidate = normalizeXUsername(match[1]);
            return RESERVED_X_PATHS.has(candidate) ? null : candidate;
          })
          .filter((name) => Boolean(name && isValidXUsername(name))),
      ),
    ];
    if (candidates.length === 1) break;
    await assertXPageReady(page);
    if (typeof page.waitForTimeout === "function") await page.waitForTimeout(1000);
    else break;
  }

  if (candidates.length !== 1) {
    throw createCodedError(
      "X_USERNAME_UNRESOLVED",
      `Username X tidak ditemukan atau tidak unik: ${candidates.join(", ") || "-"}`,
    );
  }
  logInfo(log, `[FLOW] X username: @${candidates[0]}`);
  return candidates[0];
}

/**
 * @param {any} page
 * @param {{timeoutMs?: number, log?: any}} [options]
 */
async function waitForXLogin(page, { timeoutMs = LOGIN_TIMEOUT_MS, log = null } = {}) {
  const deadline = Date.now() + Math.max(1000, Number(timeoutMs) || LOGIN_TIMEOUT_MS);
  let checks = 0;
  while (Date.now() < deadline) {
    if (typeof page.isClosed === "function" && page.isClosed()) {
      throw createCodedError("X_LOGIN_REQUIRED", "Browser ditutup sebelum login X selesai.");
    }
    const probe =
      log && checks % 5 === 0
        ? (info) =>
            logInfo(
              log,
              `Cek login X #${checks}: HTTP ${info.status}, redirect=${info.finalUrl || "-"}, halaman=${info.pageUrl || "-"}`,
            )
        : null;
    if (await isXLoggedIn(page, probe)) return getXUsername(page, log);
    checks += 1;
    if (typeof page.waitForTimeout === "function") await page.waitForTimeout(2000);
    else break;
  }
  throw createCodedError("X_LOGIN_REQUIRED", "Login X tidak terdeteksi dalam batas waktu.");
}

async function captureXAvatar(page, username, accountId, log = null) {
  if (!accountId) return "";
  try {
    let rawUrl = await page.evaluate(() => {
      const switcherImg = document.querySelector(
        '[data-testid="SideNav_AccountSwitcher_Button"] img[src^="https://"]',
      );
      if (switcherImg && switcherImg.getAttribute("src")) {
        return switcherImg.getAttribute("src");
      }
      return "";
    });

    if (!rawUrl && username) {
      await page.goto(`https://x.com/${encodeURIComponent(username)}`, {
        waitUntil: "domcontentloaded",
        timeout: 20_000,
      });
      await page.waitForTimeout(1500);
      rawUrl = await page.evaluate(() => {
        const avatarImg = document.querySelector(
          '[data-testid*="UserAvatar"] img[src^="https://"]',
        );
        return avatarImg?.getAttribute("src") || "";
      });
    }

    if (!rawUrl) return "";
    const upgradedUrl = rawUrl.replace(/_normal(\.[a-z0-9]+)$/i, "_400x400$1");
    if (upgradedUrl !== rawUrl) {
      const savedHiRes = await saveProfileAvatarFromPage(page, upgradedUrl, {
        channel: "x",
        accountId,
        log,
      });
      if (savedHiRes) return savedHiRes;
    }
    return await saveProfileAvatarFromPage(page, rawUrl, {
      channel: "x",
      accountId,
      log,
    });
  } catch (error) {
    if (log && typeof log.warn === "function") {
      log.warn(`Gagal mengambil foto profil X (@${username || accountId}): ${error.message}`);
    }
    return "";
  }
}

/** @param {{profileDir?: string, accountId?: string, timeoutMs?: number, log?: any}} [options] */
async function loginX({
  profileDir,
  accountId = "",
  timeoutMs = LOGIN_TIMEOUT_MS,
  log = null,
} = {}) {
  if (!profileDir) throw new Error("Profile directory X wajib diisi.");
  const browser = new BrowserManager({
    accountName: "X",
    userDataDir: path.resolve(String(profileDir)),
    nativeChrome: true,
  });
  let page;
  try {
    page = await browser.init({ headless: false });
    await page.goto(X_LOGIN_URL, { waitUntil: "domcontentloaded" });
    const username = await waitForXLogin(page, { timeoutMs, log });
    const avatarUrl = await captureXAvatar(page, username, accountId, log);
    return { success: true, username, avatarUrl };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

/** @param {{profileDir?: string, accountName?: string, headless?: boolean, retryLogin?: boolean, log?: any}} [options] */
async function openXSession({
  profileDir,
  accountName = "X",
  headless = false,
  retryLogin = false,
  log = null,
} = {}) {
  if (!profileDir) throw new Error("Profile directory X wajib diisi.");
  const browser = new BrowserManager({
    accountName: String(accountName),
    userDataDir: path.resolve(String(profileDir)),
    nativeChrome: true,
  });
  try {
    const page = await browser.init({ headless });
    await page.goto(X_HOME_URL, { waitUntil: "domcontentloaded" });
    await assertXPageReady(page);
    if (retryLogin && !(await isXLoggedIn(page))) {
      await waitForXLogin(page, { log });
    }
    await assertXAuthenticated(page, log);
    return { browser, page };
  } catch (error) {
    await browser.close().catch(() => {});
    throw error;
  }
}

async function readEditableText(locator) {
  return String(
    await locator.evaluate((node) => {
      const box = /** @type {any} */ (node);
      return box.value || box.innerText || box.textContent || "";
    }),
  );
}

async function waitForUniqueComposer(page, { timeoutMs = 8000 } = {}) {
  const composer = page.locator(SELECTORS.composer);
  const first = typeof composer?.first === "function" ? composer.first() : null;
  if (first && typeof first.waitFor === "function") {
    await first.waitFor({ state: "attached", timeout: timeoutMs }).catch(() => {});
  }
  const count = typeof composer?.count === "function" ? await composer.count() : 0;
  if (count !== 1) {
    throw createCodedError(
      "X_COMPOSER_AMBIGUOUS",
      `Composer X tidak ditemukan atau tidak unik (${count}).`,
    );
  }
  return composer.first();
}

async function isButtonDisabled(button) {
  if (!button) return true;
  try {
    if (typeof button.isDisabled === "function") {
      const disabled = await button.isDisabled();
      if (disabled) return true;
    }
    if (typeof button.getAttribute === "function") {
      const ariaDisabled = await button.getAttribute("aria-disabled");
      if (ariaDisabled === "true") return true;
      const disabledAttr = await button.getAttribute("disabled");
      if (disabledAttr !== null) return true;
    }
    return false;
  } catch (_error) {
    return true;
  }
}

function normalizeTextForCompare(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

async function findMatchingTweetUrlOnPage(
  page,
  expectedText,
  { excludeUrls = new Set(), username = "" } = {},
) {
  if (typeof page.evaluate !== "function") return null;
  const rows = await page.evaluate(X_SEARCH_TWEETS_JS).catch(() => null);
  if (!Array.isArray(rows)) return null;
  const expected = normalizeTextForCompare(expectedText);
  const expectedUser = normalizeXUsername(username);
  const matches = new Set();
  for (const row of rows) {
    const postUrl = normalizeXPostUrl(row?.href);
    if (!postUrl || excludeUrls.has(postUrl)) continue;
    const urlAuthorMatch = postUrl.match(/^https:\/\/x\.com\/([a-z0-9_]{1,15})\/status\/\d+$/i);
    const author = normalizeXUsername(row?.author || (urlAuthorMatch ? urlAuthorMatch[1] : ""));
    if (expectedUser && author !== expectedUser) continue;
    if (normalizeTextForCompare(row?.text) === expected) matches.add(postUrl);
  }
  if (matches.size !== 1) return null;
  return Array.from(matches)[0];
}

module.exports = {
  assertXAuthenticated,
  assertXPageReady,
  findMatchingTweetUrlOnPage,
  getXUsername,
  isButtonDisabled,
  isXLoggedIn,
  logInfo,
  loginX,
  openXSession,
  readEditableText,
  waitForUniqueComposer,
  waitForXLogin,
};
