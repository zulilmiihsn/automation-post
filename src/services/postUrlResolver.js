const Logger = require("../utils/logger");
const InteractionEngine = require("../core/interactionEngine");
const { cleanFacebookPostUrl, isFacebookPostUrl } = require("../utils/facebookPostUrl");
const { readFacebookMasterCandidates, findProvenMaster } = require("./viralMasterProof");

const DEFAULT_TIMEOUT_MS = (() => {
  const value = Number.parseInt(process.env.FB_POST_URL_TIMEOUT_MS || "", 10);
  return Number.isFinite(value) && value > 0 ? value : 90000;
})();

const POLL_INTERVAL_MS = 700;

function postIdentity(value) {
  const clean = cleanFacebookPostUrl(value);
  if (!clean || !isFacebookPostUrl(clean)) return null;
  const url = new URL(clean);
  url.hostname = "www.facebook.com";
  return url.href;
}

/**
 * Normalisasi teks untuk pencocokan fingerprint.
 * Hanya huruf, angka, dan spasi supaya emoji / tanda baca yang dirender beda
 * oleh Facebook tidak memutus pencocokan.
 *
 * @param {string} value
 * @returns {string}
 */
function normalizeForMatch(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Cari URL permalink postingan baru di timeline / feed.
 *
 * Kenapa tidak langsung memakai article pertama?
 * - Facebook bisa menaruh postingan pinned atau konten lama di posisi pertama.
 * - Feed bisa belum selesai render saat fungsi ini dipanggil.
 *
 * Kandidat master harus cocok dengan identitas, teks, waktu, foto, dan permalink.
 */
class PostUrlResolver {
  constructor(page, accountName = "POST_URL") {
    this.page = page;
    this.engine = new InteractionEngine(page, accountName);
    this.logger = new Logger(accountName);
  }

  /**
   * Ambil semua link postingan yang sedang terlihat sebelum publish.
   * Dipakai untuk membedakan postingan baru vs postingan lama.
   *
   * @returns {Promise<string[]>}
   */
  async snapshotPostLinks() {
    return this.page
      .evaluate(() => {
        const isPostHref = (href) => {
          if (!/^https:\/\/(www|web|m)\.facebook\.com\//i.test(href)) return false;
          if (
            /\/(groups|messages|notifications|friends|reels|watch|stories|marketplace|business)\//i.test(
              href,
            )
          ) {
            return false;
          }
          if (/\/(posts|share\/p)\//i.test(href)) return true;
          if (/\/photos\//i.test(href)) return true;
          if (/\/permalink\.php/i.test(href) && /story_fbid=/i.test(href)) return true;
          if (/\/photo(?:s)?\/?\?/i.test(href) && /fbid=/i.test(href)) return true;
          return false;
        };

        const links = new Set();
        const articles = Array.from(document.querySelectorAll('div[role="article"]'));
        for (const article of articles) {
          for (const anchor of /** @type {NodeListOf<HTMLAnchorElement>} */ (
            article.querySelectorAll("a[href]")
          )) {
            if (isPostHref(anchor.href)) links.add(anchor.href);
          }
        }
        return Array.from(links).slice(0, 100);
      })
      .catch(() => []);
  }

  /**
   * Resolve URL postingan yang baru saja dibuat.
   *
   * @param {{ text?: string, photosCount?: number, beforeLinks?: string[], timeoutMs?: number, expectedActor?: string, publishStartedAt?: number }} options
   * @returns {Promise<string|null>}
   */
  async resolve(options = {}) {
    const text = options.text || "";
    if (
      !normalizeForMatch(text) ||
      !options.expectedActor ||
      !Number.isFinite(options.publishStartedAt)
    ) {
      this.logger.warn(
        "Bukti identitas atau waktu publish tidak tersedia; permalink tidak dapat dipastikan.",
      );
      return null;
    }
    return this._resolveMasterByTimeLink(options);
  }

  // Pilih satu kandidat unik berdasarkan penulis, awal teks, foto, dan tautan waktu.
  async _findMasterTimeCandidate({ text, expectedActor, photosCount }) {
    if (!text || !expectedActor || !Number.isInteger(photosCount) || photosCount < 1) return null;
    const firstLine = text
      .split(/\r?\n/)
      .find((line) => line.trim())
      ?.trim();
    if (!firstLine) return null;
    return this.page.evaluate(
      ({ firstLine, expectedActor, photosCount }) => {
        document
          .querySelectorAll("[data-feed-time-target]")
          .forEach((node) => node.removeAttribute("data-feed-time-target"));
        const normalize = (s) => (s || "").replace(/\s+/g, " ").trim();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const cards = new Set();
        while (walker.nextNode()) {
          if (normalize(walker.currentNode.nodeValue) !== normalize(firstLine)) continue;
          let node = walker.currentNode.parentElement;
          for (let depth = 0; node && depth < 24; depth++, node = node.parentElement) {
            const links = /** @type {HTMLAnchorElement[]} */ ([
              ...node.querySelectorAll("a[href]"),
            ]);
            const authors = links.filter(
              (a) => normalize(a.innerText) === normalize(expectedActor),
            );
            const photos = links
              .map((a) => {
                try {
                  const u = new URL(a.href);
                  return u.pathname.startsWith("/photo") ? u.searchParams.get("fbid") : null;
                } catch {
                  return null;
                }
              })
              .filter(Boolean);
            const times = links.filter((a) => {
              try {
                return new URL(a.href).searchParams.get("__tn__") === ",O,P-R";
              } catch {
                return false;
              }
            });
            if (
              authors.length === 1 &&
              new Set(photos).size === photosCount &&
              times.length === 1
            ) {
              cards.add(node);
              break;
            }
          }
        }
        if (cards.size !== 1) return null;
        const card = [...cards][0];
        const time = [...card.querySelectorAll("a[href]")].find((a) => {
          try {
            return new URL(a.href).searchParams.get("__tn__") === ",O,P-R";
          } catch {
            return false;
          }
        });
        if (!time) return null;
        const ids = [
          ...new Set(
            [...card.querySelectorAll("a[href]")]
              .map((a) => {
                try {
                  const u = new URL(a.href);
                  return u.pathname.startsWith("/photo") ? u.searchParams.get("fbid") : null;
                } catch {
                  return null;
                }
              })
              .filter(Boolean),
          ),
        ];
        time.setAttribute("data-feed-time-target", "1");
        return { photoIds: ids };
      },
      { firstLine, expectedActor, photosCount },
    );
  }

  // Membuka tautan waktu adalah navigasi read-only; hasil harus cocok dalam dialog yang terbuka.
  async _openMasterTimeCandidate(options, candidate) {
    const link = this.page.locator('[data-feed-time-target="1"]');
    if ((await link.count()) !== 1) return null;
    await link.scrollIntoViewIfNeeded({ timeout: 5000 });
    await link.hover({ timeout: 5000 });
    await link.click({ timeout: 5000 });
    await this.page.waitForURL((url) => isFacebookPostUrl(url.href), { timeout: 10000 });
    const postUrl = cleanFacebookPostUrl(this.page.url());
    const dialog = this.page.getByRole("dialog").filter({ visible: true }).last();
    await dialog.waitFor({ state: "visible", timeout: 10000 });
    const normalize = (value) => normalizeForMatch(value);
    const ready = await this.engine.waitForCondition(
      async () => {
        const content = normalize(await dialog.innerText());
        return (
          content.includes(normalize(options.expectedActor)) &&
          content.includes(normalize(options.text))
        );
      },
      15000,
      200,
    );
    if (!ready) return null;
    const ids = await dialog
      .locator('a[href*="fbid="]')
      .evaluateAll((links) => links.map((a) => new URL(a.href).searchParams.get("fbid")));
    if (!candidate.photoIds.every((id) => ids.includes(id))) return null;
    return { postUrl };
  }

  // JSON timeline dapat memuat creation_time berpresisi detik, tidak seperti tooltip menit.
  async _readMasterTimelineCandidates() {
    const scripts = await this.page
      .locator('script[type="application/json"]')
      .evaluateAll((nodes) =>
        nodes
          .map((node) => node.textContent || "")
          .filter((text) => text.includes('"creation_time"') && text.includes('"permalink_url"')),
      );
    const candidates = [];
    for (const script of scripts) {
      try {
        candidates.push(...readFacebookMasterCandidates(JSON.parse(script)));
      } catch {
        // Data yang bukan JSON lengkap tidak bisa menjadi bukti.
      }
    }
    return candidates;
  }

  async _resolveMasterByTimeLink(options) {
    try {
      const timeout = options.timeoutMs || DEFAULT_TIMEOUT_MS;
      const end = Date.now() + timeout;
      // Composer tertutup tidak selalu memperbarui timeline; reload ini hanya membaca profil.
      await this.page.reload({ waitUntil: "domcontentloaded" });
      while (Date.now() < end && !this.page.isClosed()) {
        const candidate = await this._findMasterTimeCandidate(options);
        if (candidate) {
          // Facebook dapat membuang spasi tepi; isi selain whitespace tepi tetap harus sama.
          const expectedText = options.text.trim();
          const records = (await this._readMasterTimelineCandidates())
            .filter(
              (record) =>
                record.actor === options.expectedActor &&
                typeof record.text === "string" &&
                record.text.trim() === expectedText,
            )
            .map((record) => ({ ...record, text: record.text.trim() }));
          const unique = new Map();
          for (const record of records) {
            const key = JSON.stringify(record);
            unique.set(key, record);
          }
          const proof = findProvenMaster([...unique.values()], {
            actor: options.expectedActor,
            text: expectedText,
            publishStartedAt: options.publishStartedAt,
            observedAt: Date.now(),
            beforePostIds: [],
          });
          const result = await this._openMasterTimeCandidate(options, candidate);
          if (!result?.postUrl) return null;
          const alreadyPresent = (options.beforeLinks || []).some(
            (url) => postIdentity(url) === postIdentity(result.postUrl),
          );
          if (alreadyPresent) return null;
          if (proof && postIdentity(proof.postUrl) === postIdentity(result.postUrl)) {
            return result.postUrl;
          }
          return null;
        }
        await this.engine.delay(POLL_INTERVAL_MS);
      }
    } catch (error) {
      this.logger.warn(`Tidak dapat memastikan permalink master: ${error.message}`);
    }
    return null;
  }
}

module.exports = Object.assign(PostUrlResolver, { normalizeForMatch });
