const { FIELD_CONFIG, FIELD_MAP } = require("../../core/constants");
const InteractionEngine = require("../../core/interactionEngine");
const Logger = require("../../utils/logger");
const { checkLimit } = require("./limitDetector");
const { uploadMedia } = require("./mediaUploader");
const FieldFiller = require("./fieldFiller");
const {
  getCategoryForMap,
  normalizeFieldValue,
  getMappedFields,
  isDuplicateAlias,
  resolveValueAliases,
} = require("./vehicleMapper");
const { parseMemberCount, selectGroups: selectGroupsHelper } = require("./groupSelector");

function normalizeMarketplaceItemUrl(raw) {
  try {
    const url = new URL(String(raw || ""), "https://www.facebook.com");
    const host = url.hostname.toLowerCase();
    if (url.protocol !== "https:" || !(host === "facebook.com" || host.endsWith(".facebook.com"))) {
      return null;
    }
    const match = url.pathname.match(/^\/marketplace\/item\/(\d+)(?:\/|$)/);
    if (!match) return null;
    return `https://www.facebook.com/marketplace/item/${match[1]}/`;
  } catch {
    return null;
  }
}

function normalizeTextCompare(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function requireListingValue(value, label) {
  const valid =
    (typeof value === "string" && value.trim()) ||
    (typeof value === "number" && Number.isFinite(value));
  if (!valid) throw new Error(`Data listing wajib diisi: ${label}.`);
}

async function collectSellingListingUrls(page) {
  if (!page || typeof page.goto !== "function" || typeof page.evaluate !== "function") {
    throw new Error("Halaman browser tidak tersedia untuk membaca baseline Marketplace.");
  }
  await page.goto("https://www.facebook.com/marketplace/you/selling", {
    waitUntil: "domcontentloaded",
    timeout: 20000,
  });
  if (typeof page.waitForSelector === "function") {
    await page.waitForSelector('a[href*="/marketplace/item/"]', { timeout: 5000 }).catch(() => {});
  }
  const hrefs = await page.evaluate(() =>
    Array.from(document.querySelectorAll('a[href*="/marketplace/item/"]')).map(
      (node) => node.getAttribute("href") || "",
    ),
  );
  if (!Array.isArray(hrefs)) {
    throw new Error("Baseline URL listing Marketplace tidak terbaca.");
  }
  const urls = new Set();
  for (const href of hrefs) {
    const normalized = normalizeMarketplaceItemUrl(href);
    if (normalized) urls.add(normalized);
  }
  return urls;
}

class MarketplaceService {
  constructor(page, accountName = "MARKETPLACE") {
    this.page = page;
    this.engine = new InteractionEngine(page, accountName);
    this.logger = new Logger(accountName);
    this.filler = new FieldFiller(page, this.engine, this.logger);
    this.publishResponseUnverified = false;
  }

  async checkLimit(options) {
    return checkLimit(this.page, this.engine, this.logger, options);
  }

  async uploadMedia(photoData) {
    return uploadMedia(this.page, this.engine, this.logger, photoData);
  }

  parseMemberCount(text) {
    return parseMemberCount(text);
  }

  resolveValueAliases(fieldName, value) {
    return resolveValueAliases(fieldName, value);
  }

  async selectDropdown(fieldName, value) {
    return this.filler.selectDropdown(fieldName, value);
  }

  async fillText(fieldName, value) {
    return this.filler.fillText(fieldName, value);
  }

  async fillLocation(loc) {
    return this.filler.fillLocation(loc);
  }

  async collectSellingListingUrls() {
    return collectSellingListingUrls(this.page);
  }

  async postListing(listing, options = {}) {
    this.publishResponseUnverified = false;
    try {
      // --- Pemeriksaan akun ---
      await this.checkLimit();

      this.logger.info(`Memulai posting listing: ${listing.title}`);

      // --- Upload foto dan pengisian form ---
      // Keduanya berjalan bersamaan dan wajib selesai sebelum publikasi.
      const results = await Promise.allSettled([
        this.uploadMedia(listing.photos || listing.photoData || listing.photoDir),
        this.fillListingDetails(listing),
      ]);
      const failure = results.find((result) => result.status === "rejected");
      if (failure) throw failure.reason;
      await this.checkLimit();

      // --- Pemilihan grup dan publikasi ---
      const finalizeResult = await this.finalize(
        listing.targetGroups || listing.targetGroup,
        listing.maxGroups,
        {
          ...options,
          title: listing.title,
        },
      );

      if (
        finalizeResult?.verified &&
        finalizeResult?.listingUrl &&
        !this.publishResponseUnverified
      ) {
        this.logger.success(`Listing Marketplace terverifikasi: ${finalizeResult.listingUrl}`);
        return { success: true, verified: true, listingUrl: finalizeResult.listingUrl };
      }

      this.publishResponseUnverified = true;
      this.logger.warn(
        "Tombol Terbitkan sudah diklik tetapi bukti listing tayang belum terverifikasi.",
      );
      return { success: false, verified: false, unverified: true, listingUrl: null };
    } catch (err) {
      if (err.message !== "ACCOUNT_LIMIT_REACHED") {
        const cleanMsg = err.message.includes("Target page, context or browser has been closed")
          ? "Browser tertutup tiba-tiba"
          : err.message.split("\n")[0];
        this.logger.error(`Gagal: ${cleanMsg}`);
      }
      throw err;
    }
  }

  async fillListingDetails(listing) {
    this.logger.info(`Mengisi detail listing secara dinamis: ${listing.title}`);
    const { category, condition } = listing;

    const requireStep = (ok, label) => {
      if (!ok) throw new Error(`Metode wajib gagal: ${label}`);
    };

    const url = this.page.url();
    const isVehicleForm = url.includes("/create/vehicle");
    const isItemForm = url.includes("/create/item");
    requireListingValue(listing.price, "Harga");
    requireListingValue(listing.description, "Deskripsi");
    if (typeof listing.location !== "string" || !listing.location.trim()) {
      throw new Error("Data listing wajib diisi: Lokasi.");
    }
    if (!isVehicleForm) requireListingValue(listing.title, "Judul");
    if (isItemForm) {
      requireListingValue(category, "Kategori");
      requireListingValue(condition, "Kondisi");
    }

    const attr = listing.attributes || {};
    const formCategory = isVehicleForm ? "Kendaraan" : category;
    const categoryForMap = getCategoryForMap(formCategory, attr);
    const mappedFields = getMappedFields(categoryForMap, formCategory);
    const mappedValues = new Map(
      mappedFields.map((field) => [field, normalizeFieldValue(field, listing, attr)]),
    );
    if (isVehicleForm) {
      for (const field of ["Jenis kendaraan", "Tahun", "Merek", "Model", "Jarak Tempuh"]) {
        requireListingValue(mappedValues.get(field), field);
      }
      if (!/^\d+$/.test(String(mappedValues.get("Jarak Tempuh")).trim())) {
        throw new Error("Jarak Tempuh wajib berupa bilangan bulat nonnegatif.");
      }
    }

    // --- Pengisian judul (form barang) ---
    if (!isVehicleForm) {
      requireStep(await this.fillText("Judul", listing.title), "marketplace.text.title");
      await this.engine.delay(400);
    }

    // --- Pengisian harga ---
    requireStep(await this.fillText("Harga", listing.price), "marketplace.text.price");
    await this.engine.delay(500);

    if (isItemForm) {
      // --- Pemilihan kategori ---
      requireStep(await this.selectDropdown("Kategori", category), "marketplace.dropdown.category");
      await this.engine.delay(700);

      // --- Pemilihan kondisi ---
      requireStep(
        await this.selectDropdown("Kondisi", condition),
        "marketplace.dropdown.condition",
      );
      await this.engine.delay(700);
    }

    // --- Pengisian atribut sesuai kategori ---
    const filledFields = new Set(["Judul", "Harga", "Kategori", "Kondisi", "Deskripsi", "Lokasi"]);

    for (const [fieldName, value] of mappedValues) {
      if (value === undefined || value === null || value === "") continue;

      const config = FIELD_CONFIG[fieldName] || {};
      let type = config.type;
      if (isVehicleForm && fieldName === "Merek") type = "select";

      let ok = true;
      if (type === "select") ok = await this.selectDropdown(fieldName, value);
      else ok = await this.fillText(fieldName, value);

      requireStep(ok, `marketplace.field.${fieldName}`);

      filledFields.add(fieldName);
      await this.engine.delay(400);
    }

    // --- Pengisian atribut tambahan ---
    for (const [fieldName, value] of Object.entries(attr)) {
      if (filledFields.has(fieldName)) continue;
      if (value === undefined || value === null || value === "") continue;
      if (isVehicleForm && FIELD_MAP["Kendaraan"] && FIELD_MAP["Kendaraan"].includes(fieldName)) {
        continue;
      }
      if (isDuplicateAlias(fieldName)) continue;

      const config = FIELD_CONFIG[fieldName] || {};
      const ok =
        config.type === "select"
          ? await this.selectDropdown(fieldName, value)
          : await this.fillText(fieldName, value);
      requireStep(ok, `marketplace.field.${fieldName}`);
      await this.engine.delay(400);
    }

    // --- Pengisian lokasi ---
    requireStep(await this.fillLocation(listing.location.trim()), "marketplace.location");
    await this.engine.delay(500);

    // --- Pengisian deskripsi ---
    requireStep(
      await this.fillText("Deskripsi", listing.description),
      "marketplace.text.description",
    );
  }

  async _verifyPublishedListingUrl(title = "", baselineUrls = new Set()) {
    const directUrl = normalizeMarketplaceItemUrl(
      typeof this.page.url === "function" ? this.page.url() : "",
    );
    if (directUrl && !baselineUrls.has(directUrl)) {
      return directUrl;
    }
    if (typeof this.page.evaluate !== "function") return null;

    const currentUrl = typeof this.page.url === "function" ? String(this.page.url() || "") : "";
    if (
      !/\/marketplace\/you\/selling(?:\/|\?|$)/i.test(currentUrl) &&
      typeof this.page.goto === "function"
    ) {
      try {
        await this.page.goto("https://www.facebook.com/marketplace/you/selling", {
          waitUntil: "domcontentloaded",
          timeout: 20000,
        });
      } catch (_err) {
        return null;
      }
    }

    let rows;
    try {
      rows = await this.page.evaluate(() =>
        Array.from(document.querySelectorAll('a[href*="/marketplace/item/"]')).map((node) => {
          const el = /** @type {HTMLElement} */ (node);
          const container = /** @type {HTMLElement | null} */ (
            el.closest('[role="article"], [role="listitem"], [data-pagelet]') || el.parentElement
          );
          return {
            href: el.getAttribute("href") || "",
            text: String(
              el.innerText ||
                container?.innerText ||
                el.textContent ||
                container?.textContent ||
                "",
            ).trim(),
          };
        }),
      );
    } catch (_err) {
      return null;
    }
    if (!Array.isArray(rows)) return null;

    const expectedTitle = normalizeTextCompare(title);
    const matches = new Set();
    for (const row of rows) {
      const itemUrl = normalizeMarketplaceItemUrl(row?.href);
      if (!itemUrl || baselineUrls.has(itemUrl)) continue;
      if (expectedTitle && !normalizeTextCompare(row?.text).includes(expectedTitle)) continue;
      matches.add(itemUrl);
    }
    return matches.size === 1 ? [...matches][0] : null;
  }

  async finalize(targetGroups = "", maxLimit = 20, options = {}) {
    this.logger.info("Menyelesaikan postingan...");

    // --- Pindah ke halaman pemilihan grup ---
    this.logger.method("TRY", "marketplace.next.onPoint");
    const nextBtn = this.page
      .locator('button, [role="button"]')
      .filter({ hasText: /Selanjutnya|Next|Berikutnya/i })
      .first();
    try {
      await nextBtn.click({ timeout: 5000 });
    } catch (_e) {
      const disabled = await nextBtn.getAttribute("aria-disabled").catch(() => null);
      const rawDisabled = await nextBtn.isDisabled().catch(() => false);
      if (disabled === "true" || rawDisabled) {
        throw new Error(
          "Tombol Berikutnya nonaktif: form belum lengkap (cek foto terunggah + kolom wajib).",
        );
      }
      throw new Error("Tombol Berikutnya tak bisa diklik (tak temu/timeout 5 detik).");
    }
    this.logger.method("SUCCESS", "marketplace.next.onPoint");

    const pubBtn = this.page
      .locator('button, [role="button"]')
      .filter({ hasText: /Terbitkan|Publish/i })
      .first();
    await pubBtn.waitFor({ state: "visible", timeout: 10000 });

    // --- Pemilihan grup ---
    if (targetGroups) {
      await this.page
        .locator('div[role="checkbox"]')
        .first()
        .waitFor({ state: "visible", timeout: 5000 });
      const { selected } = await this.selectGroups(targetGroups, maxLimit);
      if (!selected) throw new Error("Tidak ada grup tujuan yang terpilih; listing tidak dikirim.");
    }

    // --- Publikasi ---
    // Reservasi atomik wajib berhasil sebelum satu klik Terbitkan.
    this.logger.info("Mempublikasikan listing ke Facebook...");
    this.logger.method("TRY", "marketplace.publish.onPoint");
    if (await pubBtn.isDisabled()) {
      throw new Error("Tombol Terbitkan nonaktif; listing tidak dikirim.");
    }
    if (typeof options.beforePublish !== "function") {
      /** @type {Error & { code?: string }} */
      const error = new Error(
        "Callback reservasi Marketplace (beforePublish) wajib disediakan sebelum Terbitkan.",
      );
      error.code = "MARKETPLACE_CLAIM_REQUIRED";
      throw error;
    }
    if (!(await options.beforePublish())) {
      /** @type {Error & { code?: string }} */
      const error = new Error(
        "Reservasi listing Marketplace ditolak (sudah berjalan/unverified atau budget habis).",
      );
      error.code = "MARKETPLACE_CLAIM_BLOCKED";
      throw error;
    }
    try {
      await pubBtn.click({ timeout: 5000 });
    } catch (cause) {
      /** @type {Error & { code?: string }} */
      const error = new Error(
        "Hasil klik Terbitkan tidak diketahui. Periksa Facebook sebelum mencoba lagi.",
        { cause },
      );
      error.code = "MARKETPLACE_PUBLISH_UNCERTAIN";
      throw error;
    }
    this.logger.method("SUCCESS", "marketplace.publish.onPoint");

    // --- Verifikasi bukti publikasi Facebook ---
    // Hanya menerima URL /marketplace/item/<id> atau /marketplace/you/selling
    // atau indikator publikasi positif (bukan perubahan URL sembarang atau peringatan duplikat).
    let responseDetected = false;
    let duplicateDetected = false;
    try {
      const outcome = await this.page.waitForFunction(
        () => {
          const path = window.location.pathname || "";
          if (/^\/marketplace\/(?:item\/\d+|you\/selling)(?:\/|$)/i.test(path)) {
            return "url";
          }
          const duplicateIndicator = /this looks like a duplicate|ini terlihat seperti duplikat/i;
          const publishedIndicator =
            /listing (?:published|submitted|is being reviewed)|tawaran (?:diterbitkan|sedang ditinjau)/i;
          const notices = /** @type {HTMLElement[]} */ (
            Array.from(
              document.querySelectorAll('[role="alert"], [role="status"], [role="dialog"]'),
            )
          ).filter((element) => element.getClientRects().length > 0);
          if (notices.some((element) => duplicateIndicator.test(element.innerText || ""))) {
            return "duplicate";
          }
          if (notices.some((element) => publishedIndicator.test(element.innerText || ""))) {
            return "notice";
          }
          return false;
        },
        null,
        { timeout: 30000 },
      );
      const outcomeValue =
        outcome && typeof outcome.jsonValue === "function"
          ? await outcome.jsonValue().catch(() => null)
          : outcome;
      if (outcomeValue === "duplicate") {
        duplicateDetected = true;
      } else {
        responseDetected = true;
      }
    } catch (_error) {
      responseDetected = false;
    }

    let listingUrl = null;
    if (responseDetected && !duplicateDetected) {
      const baselineUrls = options.baselineUrls instanceof Set ? options.baselineUrls : new Set();
      listingUrl = await this._verifyPublishedListingUrl(options.title || "", baselineUrls);
    }

    if (listingUrl) {
      this.publishResponseUnverified = false;
      this.logger.method("SUCCESS", "marketplace.publish.verified", `url=${listingUrl}`);
    } else {
      this.publishResponseUnverified = true;
      this.logger.warn(
        duplicateDetected
          ? "Facebook menampilkan peringatan duplikat; publikasi tidak dianggap berhasil dan antrean akun akan dihentikan."
          : "Bukti listing tayang di Facebook belum terverifikasi setelah klik Terbitkan; antrean akun akan dihentikan. Periksa Facebook sebelum melanjutkan.",
      );
    }
    try {
      await this.checkLimit({ wait: false });
    } catch (cause) {
      if (cause.message === "ACCOUNT_LIMIT_REACHED") throw cause;
      /** @type {Error & { code?: string }} */
      const error = new Error(
        "Terbitkan sudah diklik, tetapi status akun tidak dapat diperiksa. Periksa Facebook sebelum mencoba lagi.",
        { cause },
      );
      error.code = "MARKETPLACE_PUBLISH_UNCERTAIN";
      throw error;
    }
    return {
      verified: Boolean(listingUrl && !this.publishResponseUnverified),
      listingUrl: listingUrl || null,
    };
  }

  async selectGroups(targetGroups, maxLimit = 20) {
    return selectGroupsHelper(this.page, this.engine, this.logger, targetGroups, maxLimit);
  }
}

MarketplaceService.collectSellingListingUrls = collectSellingListingUrls;
MarketplaceService.normalizeMarketplaceItemUrl = normalizeMarketplaceItemUrl;

module.exports = MarketplaceService;
