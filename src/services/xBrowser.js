const path = require("node:path");
const BrowserManager = require("../core/browserManager");
const { serializeBrowserScript } = require("./threadsDm/scripts/serialize");

const X_URL = "https://x.com/";
const X_HOME_URL = "https://x.com/home";
const X_LOGIN_URL = "https://x.com/i/flow/login";
const X_COMPOSE_URL = "https://x.com/compose/post";
const MAX_X_POST_CHARS = 280;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const VERIFY_TIMEOUT_MS = 15_000;

const SELECTORS = {
  profileLink: '[data-testid="AppTabBar_Profile_Link"]',
  composer: '[data-testid="tweetTextarea_0"]',
  fileInput: 'input[data-testid="fileInput"]',
  tweetButton: '[data-testid="tweetButton"]',
  tweetButtonInline: '[data-testid="tweetButtonInline"]',
  tweetArticle: 'article[data-testid="tweet"]',
  toast: '[data-testid="toast"]',
};

const RESERVED_X_PATHS = new Set([
  "account",
  "accounts",
  "bookmarks",
  "compose",
  "explore",
  "hashtag",
  "home",
  "i",
  "intent",
  "jobs",
  "lists",
  "login",
  "logout",
  "messages",
  "notifications",
  "privacy",
  "search",
  "settings",
  "share",
  "signup",
  "tos",
]);

const RESERVED_DM_SEGMENTS = new Set(["compose", "settings", "requests", "media"]);

const QUERY_STOP_WORDS = new Set([
  "dan",
  "di",
  "ke",
  "dari",
  "yang",
  "yg",
  "untuk",
  "buat",
  "the",
  "and",
  "for",
  "with",
  "ini",
  "itu",
]);

const BUYER_INTENT_RULES = [
  { keyword: "wtb", pattern: /\bwtb\b/i, weight: 25 },
  { keyword: "want to buy", pattern: /\bwant\s+to\s+buy\b/i, weight: 25 },
  { keyword: "looking for", pattern: /\blooking\s+for\b/i, weight: 20 },
  { keyword: "ada yang jual", pattern: /\bada(?:kah)?\s+(?:yang|yg)\s+jual\b/i, weight: 25 },
  { keyword: "info yang jual", pattern: /\binfo\s+(?:yang|yg)\s+jual\b/i, weight: 25 },
  { keyword: "mau beli", pattern: /\b(?:mau|ingin|pengen)\s+beli\b/i, weight: 20 },
  { keyword: "cari", pattern: /\b(?:mencari|nyari|cari)\b/i, weight: 20 },
  { keyword: "butuh", pattern: /\bbutuh\b/i, weight: 20 },
  { keyword: "rekomendasi", pattern: /\brekomendasi\b/i, weight: 15 },
  { keyword: "rekomen", pattern: /\brekomen\b/i, weight: 15 },
  { keyword: "recommend", pattern: /\brecommend(?:ation)?\b/i, weight: 15 },
  { keyword: "harga", pattern: /\bharga\b/i, weight: 12 },
  { keyword: "budget", pattern: /\bbudget\b/i, weight: 12 },
  { keyword: "jual", pattern: /\bjual\b/i, weight: 10 },
  { keyword: "cod", pattern: /\bcod\b/i, weight: 10 },
  { keyword: "bekas", pattern: /\bbekas\b/i, weight: 10 },
  { keyword: "second", pattern: /\b(?:second|seken)\b/i, weight: 10 },
  { keyword: "ready", pattern: /\bready\b/i, weight: 8 },
];

const NEGATED_BUYER_PATTERN =
  /\b(?:bukan|tidak|tak|gak|ga|nggak|enggak)\s+(?:sedang\s+|lagi\s+|mau\s+|ingin\s+)?(?:cari|nyari|mencari|butuh|beli)\b/i;

function logInfo(log, message) {
  if (log && typeof log.info === "function") log.info(message);
}

/**
 * @param {string} code
 * @param {string} [message]
 */
function createCodedError(code, message = code) {
  const error = /** @type {Error & {code?: string}} */ (new Error(message));
  error.code = code;
  return error;
}

function isXHost(hostname) {
  return /(^|\.)(x|twitter)\.com$/i.test(String(hostname || ""));
}

function isXUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    if (url.protocol !== "https:") return false;
    return isXHost(url.hostname);
  } catch (_error) {
    return false;
  }
}

function isXChallengeUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    if (!isXHost(url.hostname)) return false;
    return /(?:^|\/)(?:account\/access|i\/flow\/verify|i\/flow\/challenge)(?:\/|$)/i.test(
      url.pathname,
    );
  } catch (_error) {
    return false;
  }
}

function isXLoginUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    if (!isXHost(url.hostname)) return false;
    return /(?:^|\/)(?:login|i\/flow\/login|account\/access|i\/flow\/consent)(?:\/|$)/i.test(
      url.pathname,
    );
  } catch (_error) {
    return false;
  }
}

function normalizeXUsername(raw) {
  return String(raw || "")
    .trim()
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
}

function isValidXUsername(raw) {
  return /^[a-z0-9_]{1,15}$/i.test(normalizeXUsername(raw));
}

function normalizeXPostUrl(raw) {
  try {
    const value = String(raw || "").trim();
    if (!value) return null;
    const url = new URL(value, X_URL);
    if (!isXUrl(url.toString())) return null;
    const match = url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)\/?$/i);
    if (!match) return null;
    const user = match[1].toLowerCase();
    const id = match[2];
    if (RESERVED_X_PATHS.has(user) || id.length > 25) return null;
    return `https://x.com/${user}/status/${id}`;
  } catch (_error) {
    return null;
  }
}

function normalizeXThreadUrl(raw) {
  try {
    const value = String(raw || "").trim();
    if (!value) return null;
    const url = new URL(value, X_URL);
    if (!isXUrl(url.toString())) return null;
    const match = url.pathname.match(/^\/messages\/([A-Za-z0-9_-]{3,80})\/?$/);
    if (!match) return null;
    const conversationId = match[1];
    if (RESERVED_DM_SEGMENTS.has(conversationId.toLowerCase())) return null;
    return `https://x.com/messages/${conversationId}`;
  } catch (_error) {
    return null;
  }
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Pure buyer intent scorer for Indonesian and English X search results.
 * @param {string} text
 * @param {string} [query]
 */
function scoreXBuyerIntent(text, query = "") {
  const normalizedText = String(text || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalizedText) return { buyerScore: 0, matchedKeywords: [] };

  const matched = [];
  const seen = new Set();
  const addKeyword = (keyword) => {
    const key = String(keyword || "").toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    matched.push(key);
  };

  let score = 0;
  const negated = NEGATED_BUYER_PATTERN.test(normalizedText);
  for (const rule of BUYER_INTENT_RULES) {
    if (!rule.pattern.test(normalizedText)) continue;
    if (negated && (rule.keyword === "cari" || rule.keyword === "butuh")) continue;
    score += rule.weight;
    addKeyword(rule.keyword);
  }

  const queryTokens = [
    ...new Set(
      (
        String(query || "")
          .toLowerCase()
          .normalize("NFKC")
          .match(/[a-z0-9]+/g) || []
      ).filter((token) => token.length >= 2 && !QUERY_STOP_WORDS.has(token)),
    ),
  ];

  for (const token of queryTokens) {
    const wordPattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(token)}(?=$|[^a-z0-9])`, "i");
    if (wordPattern.test(normalizedText)) {
      score += 12;
      addKeyword(token);
    }
  }

  return {
    buyerScore: Math.min(100, Math.max(0, score)),
    matchedKeywords: matched,
  };
}

// Browser DOM scripts serialized via serializeBrowserScript (ESLint-checked).
function detectXPageStateDom() {
  const bodyText = String(document.body?.innerText || "");
  const hasChallengeIframe = Boolean(
    document.querySelector(
      'iframe[src*="arkose"], iframe[src*="funcaptcha"], iframe[src*="turnstile"], iframe[src*="captcha"], #arkose',
    ),
  );
  const hasChallengeText =
    /verify\s+your\s+identity|your\s+account\s+has\s+been\s+locked|authenticate\s+your\s+account|are\s+you\s+a\s+robot|unusual\s+login\s+activity|konfirmasi\s+identitas|akun\s+anda\s+telah\s+dikunci/i.test(
      bodyText,
    );
  const hasLoginForm = Boolean(
    document.querySelector(
      'input[autocomplete="username"], input[name="text"][autocomplete="username"]',
    ),
  );
  return {
    challengeRequired: hasChallengeIframe || hasChallengeText,
    loginRequired:
      hasLoginForm && !document.querySelector('[data-testid="AppTabBar_Profile_Link"]'),
  };
}

function extractToastPostUrlDom() {
  const toast = document.querySelector('[data-testid="toast"]');
  if (!toast) return { hasToast: false, href: null, text: "" };
  const link = toast.querySelector('a[href*="/status/"]');
  return {
    hasToast: true,
    href: link ? link.getAttribute("href") : null,
    text: String(toast.textContent || "").trim(),
  };
}

function extractSearchTweetsDom() {
  const articles = /** @type {any[]} */ ([
    ...document.querySelectorAll('article[data-testid="tweet"]'),
  ]);
  const results = [];
  for (const article of articles) {
    const links = /** @type {any[]} */ ([...article.querySelectorAll('a[href*="/status/"]')]);
    let statusHref = "";
    for (const link of links) {
      const href = String(link.getAttribute("href") || "").trim();
      if (!/^\/[A-Za-z0-9_]{1,15}\/status\/\d+\/?$/.test(href)) continue;
      if (link.querySelector("time")) {
        statusHref = href;
        break;
      }
      if (!statusHref) statusHref = href;
    }
    if (!statusHref) continue;
    const textNode = article.querySelector('[data-testid="tweetText"]');
    const text = String(textNode ? textNode.innerText || textNode.textContent : "").trim();
    if (!text) continue;
    const match = statusHref.match(/^\/([A-Za-z0-9_]{1,15})\/status\/\d+\/?$/);
    const author = match ? match[1] : "";
    results.push({ href: statusHref, author, text: text.slice(0, 2000) });
  }
  return results;
}

const X_PAGE_STATE_JS = serializeBrowserScript("X_PAGE_STATE", detectXPageStateDom);
const X_EXTRACT_TOAST_POST_URL_JS = serializeBrowserScript(
  "X_EXTRACT_TOAST_POST_URL",
  extractToastPostUrlDom,
);
const X_SEARCH_TWEETS_JS = serializeBrowserScript("X_SEARCH_TWEETS", extractSearchTweetsDom);

async function readPageStateSafe(page) {
  if (!page || typeof page.evaluate !== "function") {
    return { challengeRequired: false, loginRequired: false };
  }
  try {
    const state = await page.evaluate(X_PAGE_STATE_JS);
    return {
      challengeRequired: Boolean(state?.challengeRequired),
      loginRequired: Boolean(state?.loginRequired),
    };
  } catch (_error) {
    return { challengeRequired: false, loginRequired: false };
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

/**
 * @param {any} page
 * @param {(probe: {status: number, finalUrl: string, pageUrl: string}) => void} [onProbe]
 */
async function isXLoggedIn(page, onProbe = null) {
  if (!page || (typeof page.isClosed === "function" && page.isClosed())) return false;
  const pageUrl = typeof page.url === "function" ? page.url() : "";
  try {
    const request = typeof page.context === "function" ? page.context()?.request : null;
    if (!request || typeof request.get !== "function") {
      if (typeof onProbe === "function") onProbe({ status: 0, finalUrl: "", pageUrl });
      return false;
    }
    const response = await request.get(X_HOME_URL, {
      failOnStatusCode: false,
      maxRedirects: 5,
      timeout: 15_000,
    });
    const status = response ? response.status() : 0;
    const finalUrl = response ? response.url() : "";
    const loggedIn =
      status >= 200 &&
      status < 400 &&
      !isXLoginUrl(finalUrl) &&
      !isXChallengeUrl(finalUrl) &&
      !isXChallengeUrl(pageUrl);
    if (typeof onProbe === "function") onProbe({ status, finalUrl, pageUrl });
    return loggedIn;
  } catch (_error) {
    if (typeof onProbe === "function") onProbe({ status: 0, finalUrl: "", pageUrl });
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

/** @param {{profileDir?: string, timeoutMs?: number, log?: any}} [options] */
async function loginX({ profileDir, timeoutMs = LOGIN_TIMEOUT_MS, log = null } = {}) {
  if (!profileDir) throw new Error("Profile directory X wajib diisi.");
  const browser = new BrowserManager({
    accountName: "X",
    userDataDir: path.resolve(String(profileDir)),
  });
  let page;
  try {
    page = await browser.init({ headless: false });
    await page.goto(X_LOGIN_URL, { waitUntil: "domcontentloaded" });
    const username = await waitForXLogin(page, { timeoutMs, log });
    return { success: true, username };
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
  if (typeof button.isDisabled === "function") {
    const disabled = await button.isDisabled().catch(() => false);
    if (disabled) return true;
  }
  if (typeof button.getAttribute === "function") {
    const ariaDisabled = await button.getAttribute("aria-disabled").catch(() => null);
    if (ariaDisabled === "true") return true;
    const disabledAttr = await button.getAttribute("disabled").catch(() => null);
    if (disabledAttr !== null) return true;
  }
  return false;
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
  const rows = await page.evaluate(X_SEARCH_TWEETS_JS).catch(() => []);
  if (!Array.isArray(rows)) return null;
  const expected = normalizeTextForCompare(expectedText);
  const expectedUser = normalizeXUsername(username);
  for (const row of rows) {
    const postUrl = normalizeXPostUrl(row?.href);
    if (!postUrl || excludeUrls.has(postUrl)) continue;
    const author = normalizeXUsername(row?.author);
    if (expectedUser && author && author !== expectedUser) continue;
    if (normalizeTextForCompare(row?.text) === expected) return postUrl;
  }
  return null;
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
      const currentPostUrl = normalizeXPostUrl(typeof page.url === "function" ? page.url() : "");
      if (currentPostUrl) {
        postUrl = currentPostUrl;
        delivered = true;
        break;
      }

      if (typeof page.evaluate === "function") {
        const toast = await page.evaluate(X_EXTRACT_TOAST_POST_URL_JS).catch(() => null);
        if (toast?.hasToast) {
          delivered = true;
          const toastUrl = normalizeXPostUrl(toast.href);
          if (toastUrl) {
            postUrl = toastUrl;
            break;
          }
        }
      }

      const remainingComposers = await page
        .locator(SELECTORS.composer)
        .count()
        .catch(() => 0);
      if (remainingComposers === 0) {
        delivered = true;
        break;
      }
      if (remainingComposers === 1) {
        const currentText = (
          await readEditableText(page.locator(SELECTORS.composer).first()).catch(() => "")
        ).trim();
        if (!currentText) {
          delivered = true;
          break;
        }
      }
      if (typeof page.waitForTimeout === "function") await page.waitForTimeout(500);
      else break;
    }

    if (!postUrl && delivered && normalizedUsername && typeof page.evaluate === "function") {
      postUrl = await findMatchingTweetUrlOnPage(page, message, { username: normalizedUsername });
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

  const baselineUrls = new Set([canonicalPostUrl]);
  if (typeof page.evaluate === "function") {
    const existingRows = await page.evaluate(X_SEARCH_TWEETS_JS).catch(() => []);
    for (const row of Array.isArray(existingRows) ? existingRows : []) {
      const existingUrl = normalizeXPostUrl(row?.href);
      if (existingUrl) baselineUrls.add(existingUrl);
    }
  }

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

    const inlineLocator = page.locator(SELECTORS.tweetButtonInline);
    const primaryLocator = page.locator(SELECTORS.tweetButton);
    const inlineCount =
      typeof inlineLocator?.count === "function" ? await inlineLocator.count() : 0;
    const primaryCount =
      typeof primaryLocator?.count === "function" ? await primaryLocator.count() : 0;

    let submitButton = null;
    if (inlineCount === 1) {
      submitButton = inlineLocator.first();
    } else if (inlineCount === 0 && primaryCount === 1) {
      submitButton = primaryLocator.first();
    } else {
      throw createCodedError(
        "X_SUBMIT_BUTTON_AMBIGUOUS",
        "Tombol kirim balasan X tidak ditemukan atau tidak unik.",
      );
    }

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
      if (typeof page.evaluate === "function") {
        const toast = await page.evaluate(X_EXTRACT_TOAST_POST_URL_JS).catch(() => null);
        if (toast?.hasToast) {
          delivered = true;
          const toastUrl = normalizeXPostUrl(toast.href);
          if (toastUrl && toastUrl !== canonicalPostUrl) {
            replyUrl = toastUrl;
            break;
          }
        }
      }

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
  MAX_X_POST_CHARS,
  RESERVED_DM_SEGMENTS,
  RESERVED_X_PATHS,
  SELECTORS,
  X_COMPOSE_URL,
  X_EXTRACT_TOAST_POST_URL_JS,
  X_HOME_URL,
  X_LOGIN_URL,
  X_PAGE_STATE_JS,
  X_SEARCH_TWEETS_JS,
  X_URL,
  assertXPageReady,
  createCodedError,
  getXUsername,
  isValidXUsername,
  isXChallengeUrl,
  isXLoggedIn,
  isXLoginUrl,
  isXUrl,
  loginX,
  normalizeXPostUrl,
  normalizeXThreadUrl,
  normalizeXUsername,
  openXSession,
  publishXPost,
  replyToXPost,
  scoreXBuyerIntent,
  searchXBuyerPosts,
  waitForXLogin,
};
