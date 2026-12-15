const BrowserManager = require("../core/browserManager");
const Logger = require("../utils/logger");
const { saveProfileAvatarFromPage } = require("../utils/profileAvatar");
const { getThreadsReplyAccountUsername } = require("./threadsReplies");

const THREADS_URL = "https://www.threads.com/";
const THREADS_SETTINGS_URL = `${THREADS_URL}settings`;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
// Sidebar label can be "CreateNew thread" / "BuatThread baru".
const CREATE_PATTERN = /create|buat|new thread|thread baru/i;
const POST_PATTERN = /^(post|posting|postingan|share|bagikan)$/i;

const logger = new Logger("THREADS");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function normalizeUi(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

function isThreadsUrl(value) {
  try {
    const url = new URL(value);
    return /(^|\.)threads\.(com|net)$/i.test(url.hostname);
  } catch (_err) {
    return false;
  }
}

function isThreadsLoginUrl(value) {
  try {
    const url = new URL(value);
    if (/instagram\.com$/i.test(url.hostname)) return true;
    return /(^|\/)(login|accounts|challenge)(\/|$)/i.test(url.pathname);
  } catch (_err) {
    return false;
  }
}

async function isThreadsLoggedIn(page) {
  if (!page || page.isClosed()) return false;
  try {
    // The public home feed shows Create/Profile buttons and other people's
    // profile links even when logged out. Only an authenticated endpoint is
    // a safe signal: /settings redirects to /login when there is no session.
    const response = await page.context().request.get(THREADS_SETTINGS_URL, {
      failOnStatusCode: false,
      maxRedirects: 5,
      timeout: 15_000,
    });
    const finalUrl = response.url();
    return response.status() < 400 && !isThreadsLoginUrl(finalUrl);
  } catch (_err) {
    return false;
  }
}

async function getThreadsUsername(page) {
  try {
    // Reuse the current Threads page when possible; callers check the session.
    if (!isThreadsUrl(page.url()) || isThreadsLoginUrl(page.url())) {
      await page.goto(THREADS_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
    }

    // Do not read any profile link from the feed: the public page contains
    // other people's links. Read the Profile link inside the sidebar
    // navigation. Responsive copies must all point to the same account.
    const profileLinks = page
      .locator('[role="navigation"] a[role="link"][href^="/@"]')
      .filter({ hasText: /^(Profile|Profil)$/i });
    await profileLinks.first().waitFor({ state: "attached", timeout: 10_000 });
    const hrefs = await profileLinks.evaluateAll((links) =>
      links.map((link) => link.getAttribute("href")),
    );
    const paths = new Set(hrefs);
    if (paths.size !== 1) return null;
    const match = hrefs[0]?.match(/^\/@([A-Za-z0-9._]+)\/?$/);
    return match ? match[1] : null;
  } catch (_err) {
    return null;
  }
}

async function waitForThreadsLogin(page, { timeoutMs = LOGIN_TIMEOUT_MS, log = logger } = {}) {
  const deadline = Date.now() + Math.max(10_000, Number(timeoutMs) || LOGIN_TIMEOUT_MS);
  while (Date.now() < deadline) {
    if (page.isClosed()) throw new Error("Browser ditutup sebelum login selesai.");
    if (await isThreadsLoggedIn(page)) return true;
    await delay(2000);
  }
  throw new Error("Login Threads timeout. Jalankan ulang lalu login manual di browser.");
}

async function openThreadsSession({
  profileDir = "",
  headless = false,
  accountName = "THREADS",
  retryLogin = true,
} = {}) {
  if (!profileDir) throw new Error("Profile Threads wajib diisi.");
  const browser = new BrowserManager({ accountName, userDataDir: profileDir });
  const page = await browser.init({ headless });
  try {
    await page.goto(THREADS_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
    if (!(await isThreadsLoggedIn(page))) {
      if (!retryLogin)
        throw new Error("Sesi Threads tidak dapat diverifikasi. Periksa login dan koneksi.");
      await delay(2000);
      if (!(await isThreadsLoggedIn(page))) {
        throw new Error("Belum login Threads. Jalankan login manual dulu.");
      }
    }
    return { browser, page };
  } catch (err) {
    await browser.close().catch(() => {});
    throw err;
  }
}

async function captureThreadsAvatar(page, username, accountId) {
  if (!username || !accountId) return "";
  try {
    await page.goto(`${THREADS_URL}@${encodeURIComponent(username)}`, {
      waitUntil: "domcontentloaded",
      timeout: 20_000,
    });
    await delay(1500);
    const rawUrl = await page.evaluate((handle) => {
      const lowerHandle = String(handle || "").toLowerCase();
      const imgs = [...document.querySelectorAll('img[src^="https://"]')].filter((img) => {
        const rect = img.getBoundingClientRect();
        return rect.width >= 40 && rect.height >= 40 && rect.top >= 0 && rect.top < 460;
      });
      const prioritized = imgs.find((img) => {
        const alt = String(img.getAttribute("alt") || "").toLowerCase();
        return (
          (lowerHandle && alt.includes(lowerHandle)) ||
          alt.includes("profile picture") ||
          alt.includes("foto profil")
        );
      });
      const prioritizedSrc = prioritized?.getAttribute("src") || "";
      if (prioritizedSrc) return prioritizedSrc;
      const square = imgs.find((img) => {
        const rect = img.getBoundingClientRect();
        return rect.width <= 320 && Math.abs(rect.width - rect.height) <= 12;
      });
      return square?.getAttribute("src") || "";
    }, username);
    if (!rawUrl) return "";
    return await saveProfileAvatarFromPage(page, rawUrl, {
      channel: "threads",
      accountId,
      log: logger,
    });
  } catch (error) {
    logger.warn(`Gagal mengambil foto profil Threads (@${username}): ${error.message}`);
    return "";
  }
}

async function loginThreads({
  profileDir = "",
  accountId = "",
  timeoutMs = LOGIN_TIMEOUT_MS,
} = {}) {
  if (!profileDir) throw new Error("Profile Threads wajib diisi.");
  const browser = new BrowserManager({ accountName: "THREADS", userDataDir: profileDir });
  const page = await browser.init({ headless: false });
  try {
    await page.goto(THREADS_URL, { waitUntil: "domcontentloaded", timeout: 60_000 });
    await delay(2000);
    if (await isThreadsLoggedIn(page)) {
      logger.success("Threads sudah login.");
      const username = await getThreadsUsername(page);
      const avatarUrl = await captureThreadsAvatar(page, username, accountId);
      return { success: true, alreadyLoggedIn: true, username, avatarUrl };
    }
    logger.info(
      "Login manual di browser yang terbuka. Selesaikan login/2FA, lalu tunggu sampai halaman Threads terbuka.",
    );
    await waitForThreadsLogin(page, { timeoutMs });
    logger.success("Login Threads tersimpan di profile.");
    const username = await getThreadsUsername(page);
    const avatarUrl = await captureThreadsAvatar(page, username, accountId);
    return { success: true, alreadyLoggedIn: false, username, avatarUrl };
  } finally {
    await browser.close().catch(() => {});
  }
}

async function openComposer(page) {
  if (!isThreadsUrl(page.url()) || isThreadsLoginUrl(page.url())) {
    throw new Error("Halaman Threads tidak siap untuk membuka composer.");
  }
  const navigation = page.locator('[role="navigation"]').first();
  const createButton = navigation.getByRole("button", { name: CREATE_PATTERN }).first();
  await createButton.click({ timeout: 15_000 });
  const dialog = page.locator('div[role="dialog"]').first();
  await dialog.waitFor({ state: "visible", timeout: 15_000 });
  const textbox = dialog.locator('div[contenteditable="true"][role="textbox"]').first();
  await textbox.waitFor({ state: "visible", timeout: 15_000 });
  return { dialog, textbox };
}

async function fillComposer(_page, textbox, text) {
  await textbox.fill(text, { timeout: 5000 });
  const finalText = normalizeUi(await textbox.innerText());
  if (finalText !== normalizeUi(text)) throw new Error("Teks Threads tidak terisi lengkap.");
}

async function waitForImagePreview(page, dialog) {
  const preview = (dialog || page).locator('img[src^="blob:"]').first();
  await preview.waitFor({ state: "visible", timeout: 30_000 });
  await page.waitForFunction(
    () =>
      /** @type {HTMLImageElement[]} */ ([
        ...document.querySelectorAll('div[role="dialog"] img[src^="blob:"]'),
      ]).some((img) => img.complete && img.naturalWidth > 0),
    null,
    { timeout: 30_000 },
  );
}

async function attachImage(page, dialog, imagePath) {
  if (!imagePath) return false;
  const input = dialog.locator('input[type="file"]').first();
  await input.setInputFiles(imagePath, { timeout: 15_000 });
  await waitForImagePreview(page, dialog);
  return true;
}

async function selectThreadsTopic(page, dialog, topic) {
  const input = dialog
    .locator('input[placeholder="Community or topic"], input[placeholder="Komunitas atau topik"]')
    .first();
  if (!(await input.count())) throw new Error("Kolom topik Threads tidak ditemukan.");
  await input.fill(topic);
  const option = page
    .getByRole("option")
    .filter({
      has: page.getByText(topic, { exact: true }),
    })
    .first();
  await option.waitFor({ state: "visible", timeout: 15_000 });
  await option.click();
  await option.waitFor({ state: "hidden", timeout: 5000 });
  if ((await input.inputValue()).trim() !== topic) {
    throw new Error(`Topik "${topic}" tidak berhasil dipilih.`);
  }
}

async function observePublishConfirmation(page) {
  await page.evaluate(() => {
    window.__threadsPublishConfirmation?.observer?.disconnect();
    const state = { confirmed: false, observer: null };
    const fullMessage =
      /^(?:your thread (?:was|has been) posted|thread (?:was|has been) posted|thread posted|your post (?:was|has been) posted|postingan (?:anda|kamu) (?:sudah |berhasil )?(?:dibagikan|diposting)|postingan berhasil (?:dibagikan|diposting))[.!]?$/i;
    const inspect = (node) => {
      if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.TEXT_NODE) return;
      const parent = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
      if (!parent || !parent.isConnected) return;
      const values = node.nodeType === Node.TEXT_NODE ? [node] : [];
      if (node.nodeType === Node.ELEMENT_NODE) {
        const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
        while (walker.nextNode()) values.push(walker.currentNode);
      }
      for (const item of values) {
        const text = String(item.textContent || "")
          .replace(/\s+/g, " ")
          .trim();
        const isStatus = Boolean(item.parentElement?.closest('[role="status"], [role="alert"]'));
        if (fullMessage.test(text) || (isStatus && /^(posted|diposting|dibagikan)$/i.test(text))) {
          state.confirmed = true;
          break;
        }
      }
    };
    state.observer = new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === "characterData") inspect(change.target);
        for (const node of change.addedNodes) inspect(node);
        if (state.confirmed) break;
      }
    });
    state.observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
    });
    window.__threadsPublishConfirmation = state;
  });
}

async function clickPostButton(_page, dialog, onSubmit) {
  const button = dialog.getByRole("button", { name: POST_PATTERN }).first();
  await button.waitFor({ state: "visible", timeout: 12_000 });
  onSubmit();
  await button.click({ timeout: 12_000 });
  return true;
}

async function findPostLinks(page, text) {
  const snippet = normalizeUi(text);
  if (!snippet) return [];
  return page.evaluate((needle) => {
    const norm = (value) =>
      String(value || "")
        .replace(/\s+/g, " ")
        .trim();
    const results = new Set();
    const anchors = /** @type {HTMLAnchorElement[]} */ ([
      ...document.querySelectorAll('a[href*="/post/"]'),
    ]);
    for (const anchor of anchors) {
      const url = new URL(anchor.href);
      if (!/^\/@[^/]+\/post\/[^/]+\/?$/.test(url.pathname)) continue;
      /** @type {HTMLElement | null} */
      let node = anchor;
      for (let depth = 0; depth < 8 && node; depth += 1, node = node.parentElement) {
        if (norm(node.innerText).includes(needle)) {
          results.add(`${url.origin}${url.pathname.replace(/\/$/, "")}`);
          break;
        }
      }
    }
    return [...results];
  }, snippet);
}

async function findPostLink(page, text) {
  return (await findPostLinks(page, text).catch(() => []))[0] || null;
}

async function snapshotProfilePosts(page, text, session) {
  const username = session?.username || (await getThreadsReplyAccountUsername(page));
  if (session) session.username = username;
  const profileUrl = `${THREADS_URL}@${encodeURIComponent(username)}`;
  if (page.url().replace(/\/$/, "") !== profileUrl) {
    await page.goto(profileUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
  }
  await page.waitForFunction(
    (author) => {
      const links = [...document.querySelectorAll('a[href*="/post/"] time')];
      const hasPost = links.some((time) => {
        const pathname = time.closest("a")?.getAttribute("href") || "";
        return pathname.toLowerCase().startsWith(`/@${author.toLowerCase()}/post/`);
      });
      const empty = /^(no threads yet|belum ada thread|belum ada postingan)$/im.test(
        document.body?.innerText || "",
      );
      return hasPost || empty;
    },
    username,
    { timeout: 20_000 },
  );
  return { username, links: await findPostLinks(page, text) };
}

async function findNewProfilePost(page, text, snapshot, log = logger) {
  if (!snapshot) return { postUrl: null, reason: "profile-baseline-missing" };
  let stage = "profile-navigation";
  try {
    await page.goto(`${THREADS_URL}@${encodeURIComponent(snapshot.username)}`, {
      waitUntil: "domcontentloaded",
      timeout: 60_000,
    });
    stage = "profile-search";
    const result = await page.waitForFunction(
      ({ expected, username, oldLinks }) => {
        const norm = (value) =>
          String(value || "")
            .replace(/\s+/g, " ")
            .trim();
        for (const anchor of /** @type {NodeListOf<HTMLAnchorElement>} */ (
          document.querySelectorAll('a[href*="/post/"]')
        )) {
          const url = new URL(anchor.href);
          if (!/^\/@[^/]+\/post\/[^/]+\/?$/.test(url.pathname)) continue;
          const author = decodeURIComponent(url.pathname.split("/")[1]);
          const link = `${url.origin}${url.pathname.replace(/\/$/, "")}`;
          if (author.toLowerCase() !== `@${username}`.toLowerCase() || oldLinks.includes(link))
            continue;
          /** @type {HTMLElement | null} */
          let node = anchor;
          for (let depth = 0; depth < 8 && node; depth += 1, node = node.parentElement) {
            if (norm(node.innerText).includes(expected)) return link;
          }
        }
        return false;
      },
      { expected: normalizeUi(text), username: snapshot.username, oldLinks: snapshot.links },
      { timeout: 15_000 },
    );
    return { postUrl: await result.jsonValue(), reason: null };
  } catch (error) {
    const reason = page.isClosed()
      ? "browser-closed-after-submit"
      : stage === "profile-navigation"
        ? "profile-navigation-failed"
        : error.name === "TimeoutError"
          ? "profile-post-not-found-before-timeout"
          : "profile-search-failed";
    const detail = String(error.message || "Tidak ada detail")
      .split("\n")[0]
      .slice(0, 200);
    log.warn(`Verifikasi URL: ${reason} (${stage}; ${error.name || "Error"}): ${detail}`);
    return { postUrl: null, reason };
  }
}

async function waitForPublishEvidence(page, text, snapshot = null, log = logger) {
  if (page.isClosed()) return { status: "unverified", reason: "browser-closed-after-submit" };
  try {
    await page.waitForFunction(
      () =>
        window.__threadsPublishConfirmation?.confirmed === true &&
        ![...document.querySelectorAll('div[role="dialog"]')].some((dialog) => {
          const style = getComputedStyle(dialog);
          return (
            style.display !== "none" &&
            style.visibility !== "hidden" &&
            dialog.getClientRects().length > 0
          );
        }),
      null,
      { timeout: 30_000 },
    );
  } catch (error) {
    const reason = page.isClosed()
      ? "browser-closed-after-submit"
      : error.name === "TimeoutError"
        ? "publish-confirmation-timeout"
        : "publish-confirmation-failed";
    const detail = String(error.message || "Tidak ada detail")
      .split("\n")[0]
      .slice(0, 200);
    log.warn(`Verifikasi URL: ${reason} (konfirmasi Threads; ${error.name || "Error"}): ${detail}`);
    return { status: "unverified", reason };
  }
  const result = await findNewProfilePost(page, text, snapshot, log);
  return result.postUrl
    ? { status: "published", postUrl: result.postUrl }
    : { status: "unverified", reason: result.reason };
}

async function verifyPublishedDetails(page, postUrl, { text, topic, imageRequired }) {
  try {
    if (page.url() !== postUrl) {
      await page.goto(postUrl, { waitUntil: "domcontentloaded", timeout: 60_000 });
    }
    await page.waitForFunction(
      ({ text: expected, topic: expectedTopic, imageRequired: needsImage }) => {
        const norm = (value) =>
          String(value || "")
            .replace(/\s+/g, " ")
            .trim();
        const needle = norm(expected);
        const leaves = [...document.querySelectorAll("span, p")].filter(
          (el) => el.children.length === 0 && norm(el.textContent).includes(needle.slice(0, 24)),
        );
        for (const leaf of leaves) {
          /** @type {HTMLElement | null} */
          let node = /** @type {HTMLElement} */ (leaf);
          for (let depth = 0; node && depth < 10; depth += 1, node = node.parentElement) {
            const body = norm(node.innerText);
            if (!body.includes(needle) || body.length > needle.length + 500) continue;
            const topicOk =
              !expectedTopic ||
              /** @type {HTMLAnchorElement[]} */ ([
                ...node.querySelectorAll('a[href*="serp_type=tags"]'),
              ]).some((a) => norm(a.innerText).toLowerCase() === expectedTopic.toLowerCase());
            const imageOk =
              !needsImage ||
              [...node.querySelectorAll("img")].some(
                (img) =>
                  /^https?:/.test(img.currentSrc || img.src) &&
                  img.complete &&
                  img.naturalWidth >= 200,
              );
            if (topicOk && imageOk) return true;
          }
        }
        return false;
      },
      { text, topic, imageRequired },
      { timeout: 15_000 },
    );
    return { ok: true };
  } catch (_err) {
    return { ok: false, reason: "published-details-unavailable" };
  }
}

async function publishThread(
  page,
  { text = "", imagePath = null, topic = "", session = null, log = logger } = {},
) {
  let dialog = null;
  let submitAttempted = false;
  let currentStage = "snapshot profil";
  try {
    // Require a baseline so an older identical post cannot be mistaken for this attempt.
    const started = Date.now();
    let stage = Date.now();
    const report = (name) => {
      log.info(`${name}: ${Date.now() - stage} ms`);
      stage = Date.now();
    };
    const snapshot = await snapshotProfilePosts(page, text, session);
    report("Snapshot profil");
    currentStage = "composer";
    const composer = await openComposer(page);
    report("Composer");
    dialog = composer.dialog;
    currentStage = "topik, teks, dan gambar";
    if (topic) await selectThreadsTopic(page, dialog, topic);
    await fillComposer(page, composer.textbox, text);
    const imageAttached = await attachImage(page, dialog, imagePath);
    report("Topik, teks, dan preview gambar");
    currentStage = "kirim dan verifikasi";
    await observePublishConfirmation(page);
    const clicked = await clickPostButton(page, dialog, () => {
      submitAttempted = true;
    });
    if (!clicked) throw new Error("Tombol Post Threads tidak ditemukan/disabled.");
    let evidence = await waitForPublishEvidence(page, text, snapshot, log);
    report("Verifikasi URL");
    if (evidence.status === "published" && (imagePath || topic)) {
      const details = await verifyPublishedDetails(page, evidence.postUrl, {
        text,
        topic,
        imageRequired: Boolean(imagePath),
      });
      report("Verifikasi detail posting");
      if (!details.ok)
        evidence = { status: "unverified", postUrl: evidence.postUrl, reason: details.reason };
    }
    log.info(`Total posting: ${Date.now() - started} ms`);
    return { ...evidence, imageAttached };
  } catch (err) {
    await page.keyboard.press("Escape").catch(() => {});
    log.error(`Tahap ${currentStage}: ${err.message}`);
    return {
      status: submitAttempted ? "unverified" : "failed",
      reason: `${currentStage}: ${err.message}`,
    };
  } finally {
    await page
      .evaluate(() => {
        window.__threadsPublishConfirmation?.observer?.disconnect();
        delete window.__threadsPublishConfirmation;
      })
      .catch(() => {});
  }
}

module.exports = {
  THREADS_URL,
  attachImage,
  fillComposer,
  findPostLink,
  findPostLinks,
  findNewProfilePost,
  getThreadsUsername,
  isThreadsLoggedIn,
  isThreadsLoginUrl,
  isThreadsUrl,
  loginThreads,
  openComposer,
  openThreadsSession,
  observePublishConfirmation,
  publishThread,
  selectThreadsTopic,
  snapshotProfilePosts,
  verifyPublishedDetails,
  waitForPublishEvidence,
  waitForThreadsLogin,
};
