const path = require("node:path");
const BrowserManager = require("../core/browserManager");
const { saveProfileAvatarFromPage } = require("../utils/profileAvatar");

const INSTAGRAM_URL = "https://www.instagram.com/";
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const PROFILE_TIMEOUT_MS = 30_000;

function logInfo(log, message) {
  if (log && typeof log.info === "function") log.info(message);
}

const SELECTORS = {
  fileInput: 'input[type="file"][accept*="image"]',
  next: 'button:has-text("Next"), button:has-text("Lanjut")',
  caption: 'textarea[aria-label*="caption" i], textarea[aria-label*="keterangan" i]',
  share: 'button:has-text("Share"), button:has-text("Bagikan")',
  publishedCaption: "main",
  postLink: 'a[href*="/p/"], a[href*="/reel/"]',
  composer: 'div[contenteditable="true"][role="textbox"]',
};

function isInstagramUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    if (url.protocol !== "https:") return false;
    return /(^|\.)instagram\.com$/i.test(url.hostname);
  } catch {
    return false;
  }
}

function isInstagramLoginUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    return (
      /(^|\.)instagram\.com$/i.test(url.hostname) &&
      /(?:^|\/)(?:login|accounts\/login|challenge)(?:\/|$)/i.test(url.pathname)
    );
  } catch {
    return false;
  }
}

function normalizeInstagramPostUrl(raw, username = "") {
  try {
    const url = new URL(String(raw || ""), INSTAGRAM_URL);
    if (!isInstagramUrl(url.toString())) return null;
    const match = url.pathname.match(/^\/(?:([A-Za-z0-9._]+)\/)?(p|reel)\/([A-Za-z0-9_-]+)/);
    if (!match) return null;
    const hrefOwner = match[1] || "";
    const requestedOwner = username
      ? String(username)
          .trim()
          .replace(/^@+/, "")
          .replace(/[^a-z0-9._]/gi, "")
      : "";
    if (hrefOwner && requestedOwner && hrefOwner.toLowerCase() !== requestedOwner.toLowerCase()) {
      return null;
    }
    const finalOwner = hrefOwner || requestedOwner;
    const ownerPrefix = finalOwner ? `/${finalOwner}` : "";
    return `https://www.instagram.com${ownerPrefix}/${match[2]}/${match[3]}/`;
  } catch {
    return null;
  }
}

function normalizeInstagramThreadUrl(raw) {
  try {
    const url = new URL(String(raw || ""), INSTAGRAM_URL);
    if (!isInstagramUrl(url.toString())) return null;
    const match = url.pathname.match(/^\/direct\/t\/([A-Za-z0-9_-]+)/);
    if (!match) return null;
    return `https://www.instagram.com/direct/t/${match[1]}/`;
  } catch {
    return null;
  }
}

/**
 * @param {any} page
 * @param {(probe: {status: number, finalUrl: string, pageUrl: string}) => void} [onProbe]
 */
async function isInstagramLoggedIn(page, onProbe = null) {
  const response = await page.context().request.get("https://www.instagram.com/accounts/edit/");
  const status = response ? response.status() : 0;
  const finalUrl = response ? response.url() : "";
  const pageUrl = typeof page.url === "function" ? page.url() : "";
  const loggedIn = status === 200 && !isInstagramLoginUrl(finalUrl);
  if (typeof onProbe === "function") onProbe({ status, finalUrl, pageUrl });
  return loggedIn;
}

const RESERVED_INSTAGRAM_PATHS = new Set([
  "accounts",
  "direct",
  "explore",
  "popular",
  "reels",
  "settings",
  "stories",
  "tv",
]);

/** @param {any} page @param {any} [log] */
async function getInstagramUsername(page, log = null) {
  // Settings page shows the signed-in profile link in the sidebar and no feed
  // links, so identity can be resolved without guessing from home feed posts.
  logInfo(log, "[FLOW] username: buka halaman settings");
  await page.goto("https://www.instagram.com/accounts/edit/", { waitUntil: "domcontentloaded" });
  let candidates = [];
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const hrefs = await page.evaluate(() =>
      Array.from(document.querySelectorAll("a[href]")).map(
        (node) => node.getAttribute("href") || "",
      ),
    );
    candidates = [
      ...new Set(
        hrefs
          .map((href) => {
            const match = String(href).match(/^\/([a-z0-9._]{1,30})\/?$/i);
            return match ? match[1] : null;
          })
          .filter((name) => name && !RESERVED_INSTAGRAM_PATHS.has(name.toLowerCase())),
      ),
    ];
    if (candidates.length === 1) break;
    logInfo(
      log,
      `[FLOW] username: percobaan ${attempt + 1}, kandidat=${candidates.join(",") || "-"}`,
    );
    await page.waitForTimeout(1000);
  }
  if (candidates.length !== 1)
    throw new Error(
      `Username Instagram tidak ditemukan atau tidak unik: ${candidates.join(", ") || "-"}`,
    );
  logInfo(log, `[FLOW] username: @${candidates[0]}`);
  return candidates[0];
}

/**
 * @param {any} page
 * @param {{timeoutMs?: number, log?: any}} options
 */
async function waitForInstagramLogin(page, { timeoutMs = LOGIN_TIMEOUT_MS, log = null } = {}) {
  const deadline = Date.now() + Math.max(1000, timeoutMs);
  let checks = 0;
  while (Date.now() < deadline) {
    const probe =
      log && checks % 5 === 0
        ? (info) =>
            log.info(
              `Cek login #${checks}: HTTP ${info.status}, redirect=${info.finalUrl || "-"}, halaman=${info.pageUrl || "-"}`,
            )
        : null;
    if (await isInstagramLoggedIn(page, probe)) return getInstagramUsername(page, log);
    checks += 1;
    await page.waitForTimeout(2000);
  }
  throw new Error("Login Instagram tidak terdeteksi dalam batas waktu.");
}

async function captureInstagramAvatar(page, username, accountId, log = null) {
  if (!username || !accountId) return "";
  try {
    await page.goto(`https://www.instagram.com/${encodeURIComponent(username)}/`, {
      waitUntil: "domcontentloaded",
      timeout: 20_000,
    });
    await page.waitForTimeout(1500);
    const rawUrl = await page.evaluate((handle) => {
      const lowerHandle = String(handle || "").toLowerCase();
      const headerImgs = [...document.querySelectorAll('header img[src^="https://"]')].filter(
        (img) => {
          const rect = img.getBoundingClientRect();
          return rect.width >= 40 && rect.height >= 40;
        },
      );
      const prioritized = headerImgs.find((img) => {
        const alt = String(img.getAttribute("alt") || "").toLowerCase();
        return (
          (lowerHandle && alt.includes(lowerHandle)) ||
          alt.includes("profile picture") ||
          alt.includes("foto profil")
        );
      });
      return prioritized?.getAttribute("src") || headerImgs[0]?.getAttribute("src") || "";
    }, username);
    if (!rawUrl) return "";
    return await saveProfileAvatarFromPage(page, rawUrl, {
      channel: "instagram",
      accountId,
      log,
    });
  } catch (error) {
    if (log && typeof log.warn === "function") {
      log.warn(`Gagal mengambil foto profil Instagram (@${username}): ${error.message}`);
    }
    return "";
  }
}

/** @param {{profileDir?: string, accountId?: string, timeoutMs?: number, log?: any}} options */
async function loginInstagram({
  profileDir,
  accountId = "",
  timeoutMs = LOGIN_TIMEOUT_MS,
  log = null,
} = {}) {
  if (!profileDir) throw new Error("Profile directory Instagram wajib diisi.");
  const browser = new BrowserManager({
    accountName: "INSTAGRAM",
    userDataDir: path.resolve(String(profileDir)),
  });
  let page;
  try {
    page = await browser.init({ headless: false });
    await page.goto(INSTAGRAM_URL, { waitUntil: "domcontentloaded" });
    const username = await waitForInstagramLogin(page, { timeoutMs, log });
    const avatarUrl = await captureInstagramAvatar(page, username, accountId, log);
    return { success: true, username, avatarUrl };
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
}

/** @param {{profileDir?: string, headless?: boolean, accountName?: string}} options */
async function openInstagramSession({
  profileDir,
  headless = false,
  accountName = "Instagram",
} = {}) {
  if (!profileDir) throw new Error("Profile directory Instagram wajib diisi.");
  const browser = new BrowserManager({
    accountName: String(accountName),
    userDataDir: path.resolve(String(profileDir)),
  });
  const page = await browser.init({ headless });
  return { browser, page };
}

async function clickExact(page, selector, { log = null, step = "click" } = {}) {
  const locator = page.locator(selector);
  const count =
    locator && typeof locator.count === "function"
      ? await locator.count()
      : locator && typeof locator.first === "function"
        ? await locator.first().count()
        : 0;
  if (count !== 1) {
    throw new Error(`Elemen Instagram tidak ditemukan atau tidak unik (${count}): ${selector}`);
  }
  logInfo(log, `[FLOW] ${step}: selector "${selector}"`);
  await locator.first().click();
  return selector;
}

async function collectProfilePostLinks(
  page,
  username,
  { timeoutMs = PROFILE_TIMEOUT_MS, log = null, label = "profil" } = {},
) {
  const profileUrl = `https://www.instagram.com/${username}/`;
  logInfo(log, `[FLOW] ${label}: buka ${profileUrl}`);
  await page.goto(profileUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  const postLocator = page.locator(SELECTORS.postLink);
  const firstPost = typeof postLocator?.first === "function" ? postLocator.first() : null;
  if (firstPost && typeof firstPost.waitFor === "function") {
    await firstPost
      .waitFor({ state: "attached", timeout: Math.min(5000, timeoutMs) })
      .catch(() => {});
  }
  await page.waitForTimeout(1000);
  const hrefs = await postLocator.evaluateAll((nodes) =>
    nodes.map((node) => node.getAttribute("href")).filter(Boolean),
  );
  const links = hrefs.map((href) => normalizeInstagramPostUrl(href, username)).filter(Boolean);
  if (links.length === 0) {
    // Zero links is only trusted when the rendered profile itself proves an
    // empty account. A slow/unrendered profile must fail, never pose as an
    // empty baseline.
    const emptyEvidence = await page.evaluate(() => {
      const text = document.body ? document.body.innerText || "" : "";
      return /(?:no posts yet|belum ada (?:postingan|kiriman)|(?:^|[^0-9.,])0\s*(?:posts?|postingan|kiriman)\b)/i.test(
        text,
      );
    });
    if (!emptyEvidence) {
      throw new Error("Profil Instagram tidak terbaca; baseline kosong tidak dipercaya.");
    }
  }
  logInfo(log, `[FLOW] ${label}: ${links.length} permalink terbaca`);
  return links;
}

async function matchesPublishedCaption(page, url, username, caption, timeout) {
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout });
    const normalize = (value) =>
      String(value || "")
        .replace(/\s+/g, " ")
        .trim();
    const expected = normalize(caption);
    if (!expected) return false;
    const deadline = Date.now() + Math.max(1000, timeout);
    while (Date.now() < deadline) {
      const rendered = await page
        .locator(SELECTORS.publishedCaption)
        .innerText({ timeout: Math.min(2000, Math.max(200, deadline - Date.now())) })
        .catch(() => "");
      if (
        normalizeInstagramPostUrl(page.url(), username) === url &&
        normalize(rendered).includes(expected)
      ) {
        return true;
      }
      if (typeof page.waitForTimeout === "function") await page.waitForTimeout(500);
      else break;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * @param {any} page
 * @param {{caption?: string, imagePath?: string, username?: string, log?: any}} options
 */
async function publishInstagramPost(page, { caption, imagePath, username, log = null } = {}) {
  const probe = log
    ? (info) =>
        logInfo(
          log,
          `[FLOW] login probe: HTTP ${info.status} final=${info.finalUrl || "-"} halaman=${info.pageUrl || "-"}`,
        )
    : null;
  if (!(await isInstagramLoggedIn(page, probe))) throw new Error("Sesi Instagram tidak valid.");
  if (!imagePath) throw new Error("Instagram feed memerlukan gambar.");
  if (!username) throw new Error("Username Instagram wajib ada sebelum submit.");
  const text = String(caption || "").trim();
  if (!text || text.length > 2200) throw new Error("Caption Instagram tidak valid.");
  logInfo(log, `[FLOW] publish mulai: @${username} caption=${text.length} char`);

  // Baseline wajib terbaca; baseline kosong palsu bisa membuat post lama
  // dianggap sebagai bukti publish baru.
  const baseline = await collectProfilePostLinks(page, username, {
    log,
    label: "baseline",
  });

  // Direct composer URL is stable across the Create-menu variants.
  logInfo(log, "[FLOW] composer: buka /create/select/");
  await page.goto("https://www.instagram.com/create/select/", { waitUntil: "domcontentloaded" });
  let fileInput = page.locator(SELECTORS.fileInput).first();
  let fileAttempts = 0;
  for (; fileAttempts < 10 && (await fileInput.count()) === 0; fileAttempts += 1) {
    await page.waitForTimeout(1000);
    fileInput = page.locator(SELECTORS.fileInput).first();
  }
  if ((await fileInput.count()) === 0) throw new Error("Input gambar Instagram tidak ditemukan.");
  logInfo(log, `[FLOW] composer: input file siap setelah ${fileAttempts} cek`);
  await fileInput.setInputFiles(path.resolve(String(imagePath)));
  await page.waitForTimeout(1500);

  // Instagram menampilkan 1-2 layar pratinjau sebelum caption.
  let captionBox = page.locator(SELECTORS.caption).first();
  let nextClicks = 0;
  for (let step = 0; step < 4 && (await captionBox.count()) === 0; step += 1) {
    const nextLocator = page.locator(SELECTORS.next);
    const firstNext = typeof nextLocator?.first === "function" ? nextLocator.first() : null;
    if (firstNext && typeof firstNext.waitFor === "function") {
      await firstNext.waitFor({ state: "attached", timeout: 8000 }).catch(() => {});
    }
    try {
      await clickExact(page, SELECTORS.next, { log, step: "composer Next" });
      nextClicks += 1;
    } catch {
      break;
    }
    // The details screen loads after navigation; wait for the caption box to
    // appear instead of checking once and clicking Next again too early.
    for (let wait = 0; wait < 15 && (await captionBox.count()) === 0; wait += 1) {
      await page.waitForTimeout(1000);
      captionBox = page.locator(SELECTORS.caption).first();
    }
  }
  if ((await captionBox.count()) === 0) throw new Error("Kolom caption Instagram tidak ditemukan.");
  logInfo(log, `[FLOW] composer: layar caption tercapai setelah ${nextClicks} klik Next`);
  await captionBox.click();
  await page.keyboard.insertText(text);
  const currentValue = await captionBox.inputValue();
  if (String(currentValue || "").trim() !== text)
    throw new Error("Caption tidak sesuai setelah diketik; submit dibatalkan.");
  logInfo(log, "[FLOW] composer: caption terverifikasi di textarea");

  // From this point the submit may have happened. Any failure after the
  // Share click is unverified, never a retryable "failed".
  let submitTriggered = false;
  try {
    submitTriggered = true;
    await clickExact(page, SELECTORS.share, { log, step: "composer Share" });
    logInfo(log, "[FLOW] composer: Share diklik, menunggu permalink dengan caption yang sesuai");

    const deadline = Date.now() + PROFILE_TIMEOUT_MS;
    let postUrl = null;
    let poll = 0;
    while (Date.now() < deadline && !postUrl) {
      await page.waitForTimeout(3000);
      poll += 1;
      // A failed read only retries; it can never prove a new permalink.
      const links = await collectProfilePostLinks(page, username, {
        log,
        label: `verifikasi #${poll}`,
        timeoutMs: Math.max(1, deadline - Date.now()),
      }).catch(() => []);
      for (const link of new Set(links)) {
        if (baseline.includes(link)) continue;
        const timeout = Math.min(8000, deadline - Date.now());
        if (timeout <= 0) break;
        if (!(await matchesPublishedCaption(page, link, username, text, timeout))) continue;
        if (postUrl) {
          logInfo(log, "[FLOW] publish selesai: unverified (lebih dari satu caption cocok)");
          return {
            status: "unverified",
            reason: "Lebih dari satu permalink baru memiliki caption yang sama.",
          };
        }
        postUrl = link;
      }
      logInfo(
        log,
        `[FLOW] verifikasi #${poll}: ${links.length} link, caption cocok=${postUrl ? "ya" : "belum"}`,
      );
    }
    if (!postUrl) {
      logInfo(log, "[FLOW] publish selesai: unverified (tidak ada permalink baru yang cocok)");
      return {
        status: "unverified",
        reason: "Share diklik tetapi permalink baru dengan caption yang sesuai belum ditemukan.",
      };
    }
    logInfo(log, `[FLOW] publish selesai: published ${postUrl}`);
    return { status: "published", postUrl };
  } catch (error) {
    if (!submitTriggered) throw error;
    logInfo(log, "[FLOW] publish selesai: unverified (submit mungkin terjadi, verifikasi gagal)");
    return {
      status: "unverified",
      reason: `Share mungkin terkirim tetapi verifikasi gagal: ${error.message || String(error)}`,
    };
  }
}

function parseCount(text) {
  const raw = String(text || "").toLowerCase();
  const value = raw.replace(/[^\d.,]/g, "");
  if (!value) return null;
  let normalized = value;
  if (/^\d{1,3}(\.\d{3})+$/.test(value)) normalized = value.replace(/\./g, "");
  else if (value.includes(",")) normalized = value.replace(/\./g, "").replace(",", ".");
  const number = Number(normalized);
  if (!Number.isFinite(number)) return null;
  const multiplier = /(?:rb|ribu|k)\b/.test(raw) ? 1000 : 1;
  return Math.round(number * multiplier);
}

async function readInstagramMetrics(page, postUrl, { log = null } = {}) {
  const url = normalizeInstagramPostUrl(postUrl);
  if (!url) throw new Error("URL postingan Instagram tidak valid.");
  logInfo(log, `[FLOW] insight: buka ${url}`);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await page
    .waitForFunction(
      () => {
        const body = document.body.innerText || "";
        return (
          /Sorry, this page isn't available|Halaman ini tidak tersedia/i.test(body) ||
          Boolean(document.querySelector("article"))
        );
      },
      { timeout: 10000 },
    )
    .catch(() => {});
  const unavailable = await page.evaluate(() =>
    /Sorry, this page isn't available|Halaman ini tidak tersedia/i.test(
      document.body.innerText || "",
    ),
  );
  if (unavailable) throw new Error("Postingan Instagram tidak tersedia atau sudah dihapus.");
  const counts = await page.evaluate(() => {
    const text = (node) => (node?.textContent || "").trim();
    const hasLabel = (node, names) => names.includes(text(node).toLowerCase());
    const parents = Array.from(document.querySelectorAll("span"))
      .map((node) => node.parentElement)
      .filter(Boolean);
    const container = parents.find(
      (parent) =>
        Array.from(parent.children).some((node) => hasLabel(node, ["like", "suka"])) &&
        Array.from(parent.children).some((node) => hasLabel(node, ["comment", "komentar"])),
    );
    const readCount = (names) => {
      if (!container) return null;
      const children = Array.from(container.children);
      const index = children.findIndex((node) => hasLabel(node, names));
      if (index < 0) return null;
      const next = children[index + 1];
      if (!next || next.getAttribute("role") !== "button") return null;
      const value = text(next);
      return /^[\d.,]+\s*[kmrb]?$/i.test(value) ? value : null;
    };
    return {
      likes: readCount(["like", "suka"]),
      comments: readCount(["comment", "komentar"]),
    };
  });
  const likes = parseCount(counts.likes);
  const comments = parseCount(counts.comments);
  logInfo(
    log,
    `[FLOW] insight: mentah like=${JSON.stringify(counts.likes)} komentar=${JSON.stringify(counts.comments)}`,
  );
  if (likes === null || comments === null)
    throw new Error("Jumlah like/komentar tidak terbaca dengan pasti.");
  logInfo(log, `[FLOW] insight: like=${likes} komentar=${comments}`);
  return { likes, comments };
}

module.exports = {
  INSTAGRAM_URL,
  SELECTORS,
  clickExact,
  collectProfilePostLinks,
  getInstagramUsername,
  isInstagramLoggedIn,
  isInstagramLoginUrl,
  isInstagramUrl,
  loginInstagram,
  normalizeInstagramPostUrl,
  normalizeInstagramThreadUrl,
  openInstagramSession,
  parseCount,
  publishInstagramPost,
  readInstagramMetrics,
  waitForInstagramLogin,
};
