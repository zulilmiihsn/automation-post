const { chromium: plainChromium } = require("playwright");
const { chromium } = require("playwright-extra");
const StealthPlugin = require("puppeteer-extra-plugin-stealth");
const path = require("node:path");
const fs = require("node:fs");
const Logger = require("../utils/logger");

chromium.use(StealthPlugin());

/** Profil Chromium hanya boleh dipakai 1 proses dalam 1 waktu. */
const _launchingProfiles = new Set();
const _openProfiles = new Set();

/** Hapus sisa lock crash sebelumnya (bukan lock yang sedang dipegang proses hidup). */
function _clearStaleProfileLock(userDataDir) {
  for (const name of [
    "SingletonLock",
    "SingletonSocket",
    "SingletonCookie",
    "DevToolsActivePort",
  ]) {
    try {
      fs.rmSync(path.join(userDataDir, name), { force: true });
    } catch (_) {}
  }
}

const FIXED_VIEWPORT = Object.freeze({ width: 1440, height: 900 });
const CHROMIUM_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const LOW_RAM_COMMON_ARGS = Object.freeze([
  "--disable-dev-shm-usage",
  "--disable-background-networking",
  "--disable-component-update",
  "--disable-sync",
  "--disable-default-apps",
  "--disable-breakpad",
  "--no-pings",
  "--disk-cache-size=52428800",
  "--media-cache-size=16777216",
  "--js-flags=--max-old-space-size=512",
  "--renderer-process-limit=2",
  "--mute-audio",
]);

const BLOCKED_TRACKER_HOSTS = Object.freeze([
  "google-analytics.com",
  "googletagmanager.com",
  "doubleclick.net",
  "googlesyndication.com",
  "hotjar.com",
  "segment.io",
  "sentry.io",
]);

function shouldAbortResourceRequest({ resourceType = "", url = "", headless = false } = {}) {
  const type = String(resourceType || "").toLowerCase();
  // Always skip autoplay video/audio streams (heavy RAM & bandwidth, never needed for automation)
  if (type === "media") return true;
  if (headless && (type === "image" || type === "font")) return true;
  if (url) {
    try {
      const host = new URL(String(url)).hostname.toLowerCase();
      if (BLOCKED_TRACKER_HOSTS.some((base) => host === base || host.endsWith(`.${base}`))) {
        return true;
      }
    } catch {
      // ignore non-URL requests (data:, blob:)
    }
  }
  return false;
}

class BrowserManager {
  constructor(options = {}) {
    this.accountName = options.accountName || "BROWSER";
    this.logger = new Logger(this.accountName);
    this.userDataDir = options.userDataDir || path.join(process.cwd(), "fb-profile");
    this.nativeChrome = Boolean(options.nativeChrome);
    this.context = null;
    this.browser = null;
    this.viewport = { ...FIXED_VIEWPORT };
  }

  /**
   * Launch persistent browser context with anti-detection.
   * @param {{ headless?: boolean, remotePort?: number }} options
   * @returns {Promise<import('playwright-core').Page>}
   */
  async init(options = {}) {
    const { headless = false, remotePort = 0 } = options;

    if (_launchingProfiles.has(this.userDataDir) || _openProfiles.has(this.userDataDir)) {
      throw new Error(
        `Profil ${this.userDataDir} sedang dipakai proses lain. Tunggu browser sebelumnya selesai/tertutup dulu.`,
      );
    }
    _launchingProfiles.add(this.userDataDir);

    try {
      _clearStaleProfileLock(this.userDataDir);
      this.logger.info(
        `Meluncurkan browser dengan profil: ${this.userDataDir} (viewport: ${this.viewport.width}x${this.viewport.height})`,
      );

      if (this.nativeChrome) {
        this.context = await plainChromium.launchPersistentContext(this.userDataDir, {
          channel: "chrome",
          headless,
          viewport: null,
          permissions: ["clipboard-read", "clipboard-write"],
          args: [
            "--no-first-run",
            "--no-default-browser-check",
            "--disable-features=Translate,BackForwardCache,MediaRouter,OptimizationHints",
            ...LOW_RAM_COMMON_ARGS,
          ],
        });
      } else {
        this.context = await chromium.launchPersistentContext(this.userDataDir, {
          headless,
          viewport: this.viewport,
          userAgent: CHROMIUM_USER_AGENT,
          permissions: ["clipboard-read", "clipboard-write"],
          args: [
            "--no-sandbox",
            "--disable-setuid-sandbox",
            "--disable-gpu",
            `--remote-debugging-port=${remotePort}`,
            "--disable-extensions",
            "--no-singleton",
            "--disable-blink-features=AutomationControlled",
            "--disable-features=Translate,BackForwardCache,MediaRouter,OptimizationHints,IsolateOrigins,site-per-process",
            ...LOW_RAM_COMMON_ARGS,
          ],
          ignoreDefaultArgs: ["--enable-automation"],
        });
      }

      // Block heavy media/trackers always; block images & fonts too when headless
      await this.context.route("**/*", (route) => {
        const req = route.request();
        if (
          shouldAbortResourceRequest({
            resourceType: req.resourceType(),
            url: req.url(),
            headless,
          })
        ) {
          return route.abort();
        }
        return route.continue();
      });

      const pages = this.context.pages();
      this.page = pages.length > 0 ? pages[0] : await this.context.newPage();

      // Auto-accept any browser dialogs (e.g., "Leave site?") to prevent hanging
      this.page.on("dialog", async (dialog) => await dialog.accept());

      // Grant clipboard permissions
      await this.context
        .grantPermissions(["clipboard-read", "clipboard-write"], {
          origin: "https://www.facebook.com",
        })
        .catch(() => {});

      // Anti-detection: mask webdriver flag and spoof navigator properties
      // (skipped in nativeChrome mode so genuine Chrome presents its real fingerprint)
      if (!this.nativeChrome) {
        await this.page.addInitScript(() => {
          Object.defineProperty(navigator, "webdriver", { get: () => false });

          // Overwrite the `plugins` property to use a custom getter.
          Object.defineProperty(navigator, "plugins", {
            get: () => [1, 2, 3], // Fakes having plugins
          });

          // Overwrite the `languages` property to use a custom getter.
          Object.defineProperty(navigator, "languages", {
            get: () => ["id-ID", "id", "en-US", "en"],
          });

          // WebGL Spoofing (Mocking vendor to appear as standard Intel/NVIDIA instead of SwiftShader/Mesa)
          const getParameter = WebGLRenderingContext.prototype.getParameter;
          WebGLRenderingContext.prototype.getParameter = function (parameter) {
            // UNMASKED_VENDOR_WEBGL
            if (parameter === 37445) {
              return "Google Inc. (Intel)";
            }
            // UNMASKED_RENDERER_WEBGL
            if (parameter === 37446) {
              return "ANGLE (Intel, Intel(R) UHD Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)";
            }
            return getParameter.apply(this, arguments);
          };
        });
      }

      this.logger.success("Browser berhasil diinisialisasi.");
      _openProfiles.add(this.userDataDir);
      return this.page;
    } catch (err) {
      this.logger.error("Gagal menginisialisasi browser", err);
      await this.close().catch(() => {});
      throw err;
    } finally {
      _launchingProfiles.delete(this.userDataDir);
    }
  }

  async close() {
    if (this.context) {
      const pages = this.context.pages();
      for (const p of pages) {
        await p.close().catch(() => {});
      }
      await this.context.close().catch(() => {});
    }
    _openProfiles.delete(this.userDataDir);
    this.page = null;
    this.context = null;
  }

  /**
   * Wait for user to manually log in to Facebook
   * @param {number} timeoutMs
   * @returns {Promise<{success: boolean, name?: string, error?: string}>}
   */
  async waitForLogin(timeoutMs = 600000) {
    if (!this.page) throw new Error("Browser not initialized");
    try {
      const deadline = Date.now() + timeoutMs;
      let authenticated = false;
      while (Date.now() < deadline) {
        if (this.page.isClosed()) throw new Error("Browser ditutup sebelum login selesai");
        const url = new URL(this.page.url());
        const isFacebook =
          url.hostname === "facebook.com" || url.hostname.endsWith(".facebook.com");
        const isChallenge = /\/(login|checkpoint|recover|two_factor|security|confirm)(\/|$)/i.test(
          url.pathname,
        );
        if (isFacebook && !isChallenge) {
          const cookies = await this.context.cookies("https://www.facebook.com");
          const hasSession = ["c_user", "xs"].every((name) =>
            cookies.some((cookie) => cookie.name === name && cookie.value),
          );
          const loginFields = await this.page
            .locator('input[name="email"], input[name="pass"]')
            .count();
          const navigation = this.page.locator(
            '[aria-label="Beranda"], [aria-label="Home"], [aria-label="Profil Anda"]',
          );
          if (
            hasSession &&
            loginFields === 0 &&
            (await navigation
              .first()
              .isVisible()
              .catch(() => false))
          ) {
            authenticated = true;
            break;
          }
        }
        await this.page.waitForTimeout(1000);
      }
      if (!authenticated) throw new Error("Waktu login habis sebelum verifikasi selesai");
      const title = await this.page.title();
      const cleanName = title
        .replace(/\(\d+[^)]*\)/g, "")
        .replace(/\|\s*Facebook/gi, "")
        .replace(/-\s*Facebook/gi, "")
        .replace(/·\s*Facebook/gi, "")
        .replace(/\bFacebook\b/gi, "")
        .trim();
      return {
        success: true,
        name: cleanName || "User",
      };
    } catch (e) {
      return { success: false, error: `Login timeout or failed: ${e.message}` };
    }
  }

  async takeScreenshot(name) {
    if (!this.page) return;
    const filename = `debug_${name}_${Date.now()}.png`;
    const filePath = path.join(process.cwd(), "assets/debug", filename);
    await require("fs-extra").ensureDir(path.dirname(filePath));
    await this.page.screenshot({ path: filePath });
    this.logger.info(`Screenshot disimpan: ${filename}`);
  }

  /**
   * Get logged-in user profile info from Facebook CurrentUserInitialData and /me profile avatar.
   * Single strict path (no fallback chains).
   * @returns {Promise<{name: string, pic: string} | null>}
   */
  async getProfileInfo() {
    if (!this.page) return null;
    try {
      this.logger.info("Mengambil info profil...");

      const currentUrl = this.page.url();
      if (
        !currentUrl.includes("/me") &&
        !currentUrl.includes("profile.php") &&
        !currentUrl.match(/facebook\.com\/[a-zA-Z0-9.]+$/)
      ) {
        this.logger.info("Mengarahkan ke halaman /me untuk mengambil data profil lengkap...");
        await this.page
          .goto("https://www.facebook.com/me", {
            waitUntil: "domcontentloaded",
            timeout: 30000,
          })
          .catch(() => {});
      }

      // Tunggu avatar utama halaman profil siap (max 10 detik)
      const avatarSelector =
        'div[role="main"] svg[aria-label="Tindakan foto profil" i] image, div[role="main"] svg[aria-label="Profile photo actions" i] image';
      await this.page
        .locator(avatarSelector)
        .first()
        .waitFor({ state: "attached", timeout: 10000 })
        .catch(() => {});

      const profileData = await this.page.evaluate((photoSelector) => {
        const results = { name: "", pic: "" };

        // 1. Nama profil langsung dari CurrentUserInitialData milik sesi Facebook aktif
        const scripts = Array.from(document.querySelectorAll("script:not([src])"));
        for (const script of scripts) {
          const content = script.textContent || "";
          const markerIdx = content.indexOf("CurrentUserInitialData");
          if (markerIdx === -1) continue;
          const slice = content.slice(markerIdx, markerIdx + 800);
          const match = slice.match(/"NAME"\s*:\s*"((?:\\.|[^"\\])+)"/);
          if (match) {
            try {
              const decoded = JSON.parse(`"${match[1]}"`).trim();
              if (decoded.length >= 2 && decoded.length <= 70 && !/facebook/i.test(decoded)) {
                results.name = decoded;
                break;
              }
            } catch (_e) {}
          }
        }

        // 2. Foto profil langsung dari avatar utama di halaman /me
        if (results.name) {
          const el = document.querySelector(photoSelector);
          if (el) {
            const src = /** @type {SVGImageElement} */ (el).href.baseVal;
            if (src.includes("scontent")) {
              results.pic = src;
            }
          }
        }

        return results;
      }, avatarSelector);

      if (profileData.name && !/facebook/i.test(profileData.name)) {
        this.logger.success(`Profil ditemukan: ${profileData.name}`);
        return profileData;
      }

      return null;
    } catch (err) {
      this.logger.warn(`Gagal mengambil info profil: ${err.message}`);
      return null;
    }
  }
}

BrowserManager.LOW_RAM_COMMON_ARGS = LOW_RAM_COMMON_ARGS;
BrowserManager.shouldAbortResourceRequest = shouldAbortResourceRequest;

module.exports = BrowserManager;
