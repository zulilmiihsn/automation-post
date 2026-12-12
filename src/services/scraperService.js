const Logger = require("../utils/logger");
const AIService = require("./aiService");
const InteractionEngine = require("../core/interactionEngine");
const Health = require("../core/selectorHealth");

const POST_DIALOG = 'div[role="dialog"][aria-modal="true"]:visible';
const CAPTION = 'div[data-ad-comet-preview="message"]:visible';
const CDN_IMAGE = 'img[src*="fbcdn"], img[src*="scontent"]';
const SOURCE_MARKER = "data-automation-scraper-source";

/**
 * ScraperService handles extraction logic for Facebook Marketplace & Post listings.
 * Optimized with high-precision selectors discovered via Live DOM Inspection.
 */
class ScraperService {
  constructor(page, accountName) {
    this.page = page;
    this.logger = new Logger(`Scraper-${accountName}`);
    this.engine = new InteractionEngine(page, `Scraper-${accountName}`);
  }

  /**
   * Main orchestration method for scraping a single listing URL.
   */
  async scrapeListing(url) {
    this.logger.info(`Memulai Scraping: ${url}`);

    // Hemat load: buang font + video (tak perlu untuk caption/foto)
    try {
      await this.page.route("**/*", (route) => {
        const t = route.request().resourceType();
        if (t === "font" || t === "media") return route.abort();
        return route.continue();
      });
    } catch (_e) {}
    await this.engine.navigateAndStabilize(url);
    await this._stabilizePost();

    this.logger.info("Ekstraksi data...");

    const captionResult = await this.extractCaption();
    const caption = captionResult.text;

    if (!caption) {
      throw new Error("Scraping dibatalkan: caption pada dialog postingan tidak terverifikasi.");
    }

    const urls = await this.collectImageUrls();
    if (urls.length === 0) {
      throw new Error("Scraping dibatalkan: foto pada galeri postingan tidak terverifikasi.");
    }
    const enriched = await this.enrichWithAI(caption);
    const photos = await this.downloadImages(urls);
    return { ...enriched, photos, url, scrapedAt: new Date().toISOString() };
  }

  _postDialog() {
    return this.page.locator(POST_DIALOG).filter({ has: this.page.locator(CAPTION) });
  }

  /**
   * Recorder-grade stabilize: buka SeeMore scope kontainer post + scroll tipis.
   * Cap 8 detik total agar tak picu badai virtualisasi FB.
   */
  async _stabilizePost() {
    const dialog = this._postDialog();
    await dialog.waitFor({ state: "visible", timeout: 6000 });
    const more = dialog.getByRole("button", { name: /^(lihat selengkapnya|see more)$/i });
    const matches = await more.count();
    if (matches > 1) throw new Error("Tombol perluas caption tidak unik di dialog postingan.");
    if (matches === 1) await more.click({ timeout: 1000 });
    await this.page.mouse.wheel(0, 300);
    await this.engine.delay(400, 700);
    Health.record("scraper.stabilize", 0, 1);
  }

  /**
   * Extracts the main product description from the page using the single primary message selector.
   * Fails closed (returns empty text) when no message container matches.
   */
  async extractCaption() {
    this.logger.method("TRY", "scraper.caption.extract", "method=adPreviewMessage");
    const dialog = this._postDialog();
    const captions = dialog.locator(CAPTION);
    const caption =
      (await dialog.count()) === 1 && (await captions.count()) === 1
        ? (await captions.innerText({ timeout: 1000 })).trim()
        : "";
    const captionResult =
      caption.length > 5
        ? { text: caption.slice(0, 4000), method: "adPreviewMessage" }
        : { text: "", method: "none" };
    Health.record("scraper.caption", captionResult.text ? 0 : -1, 1);
    if (captionResult.text) {
      this.logger.method("SUCCESS", "scraper.caption.extract", `method=${captionResult.method}`);
    } else {
      this.logger.method("FAIL", "scraper.caption.extract", "method=none");
    }
    return captionResult;
  }

  async downloadImages(urls = []) {
    const list = [...new Set((urls || []).filter(Boolean))].slice(0, 10);
    if (list.length === 0) return [];
    // Paralel 3 jalur: hemat ~1 detik per 2 foto
    const out = [];
    for (let i = 0; i < list.length; i += 3) {
      const chunk = list.slice(i, i + 3);
      const got = await Promise.all(chunk.map((u) => this.engine.downloadImage(u)));
      if (got.some((file) => !file)) {
        throw new Error("Scraping dibatalkan: unduhan foto galeri tidak lengkap.");
      }
      out.push(...got);
    }
    return out;
  }

  async collectImageUrls() {
    this.logger.info("Mengumpulkan URL gambar HD via theater mode...");
    const urls = [];
    const seenPhotoPaths = new Set();

    // Pilih kontainer postingan yang benar-benar terlihat (abaikan dialog Messenger/Notifikasi tersembunyi)
    const dialog = this._postDialog();
    if ((await dialog.count()) !== 1) return [];
    const targetImage = await dialog.evaluate(
      (container, { imageSelector, marker }) => {
        const imgs = /** @type {HTMLImageElement[]} */ (
          Array.from(container.querySelectorAll(imageSelector))
        );
        const big = imgs
          .map((img) => {
            const r = img.getBoundingClientRect();
            return {
              img,
              w: r.width,
              h: r.height,
              area: img.naturalWidth * img.naturalHeight,
            };
          })
          .filter((x) => x.area > 0 && x.w > 200 && x.h > 50)
          .sort((a, b) => b.area - a.area)[0];
        const target = big ? big.img : null;
        if (!target?.currentSrc) return null;
        const id = "temp-theater-" + Math.random().toString(36).substring(2, 9);
        container.setAttribute(marker, id);
        target.setAttribute("data-temp-id", id);
        return { id, photoPath: new URL(target.currentSrc).pathname };
      },
      { imageSelector: CDN_IMAGE, marker: SOURCE_MARKER },
    );

    if (!targetImage) {
      this.logger.method("FAIL", "scraper.images.openTheater", "reason=no-large-image");
      this.logger.warn("Tidak ada gambar besar (>200px) ditemukan untuk membuka theater.");
      try {
        require("../core/selectorHealth").record("scraper.images", -1, 1);
      } catch (_e) {}
      return [];
    }

    const { id: targetImgId, photoPath } = targetImage;
    try {
      this.logger.method("TRY", "scraper.images.openTheater", `target=${targetImgId}`);
      const targetImg = this.page.locator(
        `[${SOURCE_MARKER}="${targetImgId}"] [data-temp-id="${targetImgId}"]`,
      );
      await targetImg.click({ timeout: 2500 });
      await this.engine.delay(1200, 1600);
      this.logger.method("SUCCESS", "scraper.images.openTheater", "index=0");
    } catch (_e) {
      this.logger.method("FAIL", "scraper.images.openTheater");
      this.logger.warn("Gagal mengklik gambar untuk mode bioskop.");
      try {
        require("../core/selectorHealth").record("scraper.images", -1, 1);
      } catch (_err) {}
      return [];
    }

    const theaterSelector = `[role="dialog"]:not([${SOURCE_MARKER}])`;
    const theater = this.page.locator(`${theaterSelector}:visible`);
    const isTheater = (await theater.count()) === 1;

    if (!isTheater) {
      this.logger.warn("Mode bioskop tidak terbuka; ekstraksi gambar dihentikan tanpa fallback.");
      this.logger.method("FAIL", "scraper.images.theater", "reason=not-in-theater");
      try {
        require("../core/selectorHealth").record("scraper.images", -1, 1);
      } catch (_e) {}
      return [];
    }

    for (let i = 0; i < 10; i++) {
      let imgUrl = null;
      let identifier = null;

      try {
        this.logger.method("TRY", "scraper.images.theaterMainImage", `index=${i}`);
        const result = await this.page.waitForFunction(
          ({ seen, theaterSelector, imageSelector, sourcePath }) => {
            const visibleDialogs = Array.from(document.querySelectorAll(theaterSelector)).filter(
              (d) => {
                const r = d.getBoundingClientRect();
                return r.width > 200 && r.height > 200;
              },
            );
            if (visibleDialogs.length !== 1) return null;
            const [dialog] = visibleDialogs;
            const imgs = /** @type {HTMLImageElement[]} */ (
              Array.from(dialog.querySelectorAll(imageSelector))
            );
            const largeImgs = imgs.filter((img) => {
              const r = img.getBoundingClientRect();
              return (
                r.width > 250 && r.height > 250 && img.naturalWidth > 0 && img.naturalHeight > 0
              );
            });
            if (largeImgs.length !== 1) return null;

            // Use the image loaded by the browser and the stable path without CDN query parameters.
            const [image] = largeImgs;
            if (!image.currentSrc) return null;
            const photo = new URL(image.currentSrc);
            const validHost =
              photo.hostname.endsWith(".fbcdn.net") || photo.hostname.endsWith(".fbsbx.com");
            if (photo.protocol !== "https:" || !validHost) return null;
            const id = photo.pathname;
            if (seen.length === 0 && id !== sourcePath) return null;
            return !seen.includes(id) ? { url: photo.href, id } : null;
          },
          {
            seen: Array.from(seenPhotoPaths),
            theaterSelector,
            imageSelector: CDN_IMAGE,
            sourcePath: photoPath,
          },
          { timeout: 2500 },
        );

        const data = await result.jsonValue();
        imgUrl = data.url;
        identifier = data.id;
        this.logger.method("SUCCESS", "scraper.images.theaterMainImage", `index=${i}`);
      } catch (_e) {
        this.logger.method("FAIL", "scraper.images.theaterMainImage", `index=${i}`);
        this.logger.info("Tidak ada gambar baru di galeri theater; berhenti.");
        break;
      }

      seenPhotoPaths.add(identifier);
      if (urls.length < 10) urls.push(imgUrl);

      this.logger.method("SUCCESS", "scraper.images.onPoint", `index=${i}`);
      await this.page.keyboard.press("ArrowRight");

      // Jeda agar animasi slide selesai
      await this.engine.delay(500, 700);
    }

    await this.page.keyboard.press("Escape");
    try {
      require("../core/selectorHealth").record("scraper.images", urls.length > 0 ? 0 : -1, 1);
    } catch (_e) {}
    this.logger.method(
      urls.length > 0 ? "SUCCESS" : "FAIL",
      "scraper.images.theater",
      `collected=${urls.length}`,
    );
    return urls;
  }

  /**
   * Enriches scraped data using AI (Qwen3).
   */
  async enrichWithAI(caption) {
    const result = await AIService.processListing(caption);
    if (!result?.mapping.title.trim() || !result.copywriting.description.trim()) {
      throw new Error("Scraping dibatalkan: pengayaan AI tidak menghasilkan listing yang valid.");
    }
    return {
      ...result.mapping,
      description: result.copywriting.description,
      ai_analysis: result.copywriting.analysis,
      missing_info: result.copywriting.missing_info,
    };
  }
}

module.exports = ScraperService;
