const path = require("node:path");
const BrowserManager = require("../core/browserManager");

const INSTAGRAM_URL = "https://www.instagram.com/";
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const PROFILE_TIMEOUT_MS = 30_000;

function logInfo(log, message) {
  if (log && typeof log.info === "function") log.info(message);
}

function logFallback(log, message) {
  if (log && typeof log.warn === "function") log.warn(`[FALLBACK] ${message}`);
}

const SELECTORS = {
  fileInput: 'input[type="file"][accept*="image"]',
  next: [
    'button:has-text("Next")',
    'button:has-text("Lanjut")',
    'div[role="button"]:has-text("Next")',
  ],
  caption: [
    'textarea[aria-label*="caption" i]',
    'textarea[aria-label*="description" i]',
    'textarea[placeholder*="caption" i]',
  ],
  share: [
    'button:has-text("Share")',
    'button:has-text("Bagikan")',
    'div[role="button"]:has-text("Share")',
  ],
  postLink: 'a[href*="/p/"], a[href*="/reel/"]',
  threadRow: 'a[href^="/direct/t/"]',
  composer: ['textarea[aria-label*="message" i]', 'div[contenteditable="true"][role="textbox"]'],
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
    const match = url.pathname.match(/^\/(?:[A-Za-z0-9._]+\/)?(p|reel)\/([A-Za-z0-9_-]+)/);
    if (!match) return null;
    const owner = username ? `/${String(username).replace(/[^a-z0-9._]/gi, "")}` : "";
    return `https://www.instagram.com${owner}/${match[1]}/${match[2]}/`;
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

/** @param {{profileDir?: string, timeoutMs?: number, log?: any}} options */
async function loginInstagram({ profileDir, timeoutMs = LOGIN_TIMEOUT_MS, log = null } = {}) {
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
    return { success: true, username };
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

async function clickFirst(page, selectors, { log = null, step = "click" } = {}) {
  for (let index = 0; index < selectors.length; index += 1) {
    const selector = selectors[index];
    const locator = page.locator(selector).first();
    if (locator && (await locator.count()) > 0) {
      if (index > 0) logFallback(log, `${step}: selector alternatif #${index + 1} "${selector}"`);
      else logInfo(log, `[FLOW] ${step}: selector "${selector}"`);
      await locator.click();
      return selector;
    }
  }
  throw new Error(`Elemen Instagram tidak ditemukan: ${selectors.join(" | ")}`);
}

async function collectProfilePostLinks(
  page,
  username,
  { timeoutMs = PROFILE_TIMEOUT_MS, log = null, label = "profil" } = {},
) {
  const profileUrl = `https://www.instagram.com/${username}/`;
  logInfo(log, `[FLOW] ${label}: buka ${profileUrl}`);
  await page.goto(profileUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
  await page.waitForTimeout(1200);
  const hrefs = await page
    .locator(SELECTORS.postLink)
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")).filter(Boolean));
  const links = hrefs.map((href) => normalizeInstagramPostUrl(href, username)).filter(Boolean);
  logInfo(log, `[FLOW] ${label}: ${links.length} permalink terbaca`);
  return links;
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
  let captionBox = page.locator(SELECTORS.caption.join(", ")).first();
  let nextClicks = 0;
  for (let step = 0; step < 4 && (await captionBox.count()) === 0; step += 1) {
    try {
      await clickFirst(page, SELECTORS.next, { log, step: "composer Next" });
      nextClicks += 1;
    } catch {
      break;
    }
    // The details screen loads after navigation; wait for the caption box to
    // appear instead of checking once and clicking Next again too early.
    for (let wait = 0; wait < 15 && (await captionBox.count()) === 0; wait += 1) {
      await page.waitForTimeout(1000);
      captionBox = page.locator(SELECTORS.caption.join(", ")).first();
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

  await clickFirst(page, SELECTORS.share, { log, step: "composer Share" });
  logInfo(log, "[FLOW] composer: Share diklik, menunggu permalink baru");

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
    }).catch(() => []);
    postUrl = links.find((link) => !baseline.includes(link)) || null;
    logInfo(
      log,
      `[FLOW] verifikasi #${poll}: ${links.length} link, baru=${postUrl ? "ya" : "belum"}`,
    );
  }
  if (!postUrl) {
    logInfo(log, "[FLOW] publish selesai: unverified (tidak ada permalink baru)");
    return {
      status: "unverified",
      reason: "Share diklik tetapi permalink baru tidak ditemukan di profil.",
    };
  }
  logInfo(log, `[FLOW] publish selesai: published ${postUrl}`);
  return { status: "published", postUrl };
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
      if (!next || next.getAttribute("role") !== "button") return "0";
      const value = text(next);
      return /^[\d.,]+\s*[kmrb]?$/i.test(value) ? value : "0";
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
  clickFirst,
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
