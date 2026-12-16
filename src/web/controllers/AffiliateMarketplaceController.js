// @ts-check
const crypto = require("node:crypto");
const path = require("node:path");
const fsPromises = require("node:fs/promises");
const fs = require("fs-extra");
const DataService = require("../services/dataService");
const shopeeAffiliateService = require("../../services/shopeeAffiliateService");
const tiktokShopService = require("../../services/tiktokShopService");
const { detectImageType } = require("../../utils/imageTypes");

const ASSETS_DIR = path.join(__dirname, "../../../assets");
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const IMAGE_FETCH_TIMEOUT_MS = 10000;

const ALLOWED_IMAGE_CDN_HOSTS = [
  "susercontent.com",
  "shopee.co.id",
  "shopee.com",
  "shopee.sg",
  "tiktokcdn.com",
  "tiktokcdn-us.com",
  "tiktokcdn-eu.com",
  "ibyteimg.com",
  "byteoversea.com",
];

/**
 * @param {string} hostname
 */
function isAllowedImageCdnHost(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase();
  if (!host) return false;
  return ALLOWED_IMAGE_CDN_HOSTS.some((base) => host === base || host.endsWith(`.${base}`));
}

/**
 * @param {string} rawUrl
 */
function normalizeUrlKey(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    return `${parsed.origin}${parsed.pathname}${parsed.search}`.replace(/\/$/, "").toLowerCase();
  } catch {
    return String(rawUrl || "")
      .trim()
      .toLowerCase();
  }
}

/**
 * Downloads a verified marketplace product image to local assets/ (SSRF-safe).
 * @param {string} rawImageUrl
 * @param {{ fetchImpl?: typeof fetch, assetsDir?: string }} [deps]
 */
async function downloadVerifiedMarketplaceImage(rawImageUrl, deps = {}) {
  const trimmed = String(rawImageUrl || "").trim();
  if (!trimmed) return { imagePath: null, imageNotice: "" };

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { imagePath: null, imageNotice: "URL foto produk tidak valid; disimpan tanpa foto." };
  }
  if (parsed.protocol !== "https:" || !isAllowedImageCdnHost(parsed.hostname)) {
    return {
      imagePath: null,
      imageNotice: "Host foto produk di luar CDN resmi Shopee/TikTok; disimpan tanpa foto.",
    };
  }

  const fetchFn = deps.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    return { imagePath: null, imageNotice: "Fetch tidak tersedia untuk unduh foto produk." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), IMAGE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetchFn(parsed.toString(), {
      method: "GET",
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        imagePath: null,
        imageNotice: `Gagal mengunduh foto produk (HTTP ${response.status}); item tetap tersimpan tanpa foto.`,
      };
    }
    const contentLength = Number(response.headers?.get?.("content-length") || 0);
    if (contentLength > MAX_IMAGE_BYTES) {
      return {
        imagePath: null,
        imageNotice: "Foto produk melebihi batas 5MB; item disimpan tanpa foto.",
      };
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
      return {
        imagePath: null,
        imageNotice: "Ukuran foto produk tidak valid; item disimpan tanpa foto.",
      };
    }
    const detected = detectImageType(buffer);
    if (!detected) {
      return {
        imagePath: null,
        imageNotice: "Format file foto tidak dikenali; item disimpan tanpa foto.",
      };
    }

    const targetDir = deps.assetsDir || ASSETS_DIR;
    await fs.ensureDir(targetDir);
    const filename = `aff-${crypto.randomUUID()}${detected.extension}`;
    await fsPromises.writeFile(path.join(targetDir, filename), buffer);
    return { imagePath: `/assets/${filename}`, imageNotice: "" };
  } catch {
    return {
      imagePath: null,
      imageNotice: "Unduh foto produk gagal; item tetap tersimpan tanpa foto.",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {any} res
 * @param {any} error
 * @param {string} fallbackMessage
 */
function handleError(res, error, fallbackMessage) {
  const statusCode =
    Number.isInteger(error?.statusCode) && error.statusCode >= 400 && error.statusCode < 600
      ? error.statusCode
      : 500;
  return res.status(statusCode).json({
    error: error?.message || fallbackMessage,
    ...(error?.code ? { code: error.code } : {}),
  });
}

class AffiliateMarketplaceController {
  static async getIntegrationsStatus(_req, res) {
    try {
      return res.json({
        shopee: shopeeAffiliateService.getStatus(),
        tiktok: tiktokShopService.getStatus(),
      });
    } catch (error) {
      return handleError(res, error, "Gagal memuat status integrasi affiliate.");
    }
  }

  static async searchShopee(req, res) {
    try {
      const result = await shopeeAffiliateService.searchProductOffers({
        keyword: typeof req.query?.q === "string" ? req.query.q : "",
        page: req.query?.page !== undefined ? Number(req.query.page) : 1,
        limit: req.query?.limit !== undefined ? Number(req.query.limit) : 12,
        sortType: typeof req.query?.sort === "string" ? req.query.sort : "commission",
      });
      return res.json(result);
    } catch (error) {
      return handleError(res, error, "Gagal mencari produk Shopee Affiliate.");
    }
  }

  static async createShopeeShortLink(req, res) {
    try {
      const body = req.body || {};
      const result = await shopeeAffiliateService.generateShortLink({
        originUrl: body.originUrl,
        subIds: body.subIds,
      });
      return res.json(result);
    } catch (error) {
      return handleError(res, error, "Gagal membuat shortlink Shopee Affiliate.");
    }
  }

  static async searchTikTok(req, res) {
    try {
      const result = await tiktokShopService.searchProducts({
        keyword: typeof req.query?.q === "string" ? req.query.q : "",
        pageSize: req.query?.limit !== undefined ? Number(req.query.limit) : 12,
        pageToken: typeof req.query?.pageToken === "string" ? req.query.pageToken : "",
      });
      return res.json(result);
    } catch (error) {
      return handleError(res, error, "Gagal mencari produk TikTok Shop.");
    }
  }

  static async importMarketplaceItem(req, res) {
    const body = req.body || {};
    const provider = String(body.provider || body.program || "")
      .trim()
      .toLowerCase();
    if (provider !== "shopee" && provider !== "tiktok") {
      return res.status(400).json({
        error: "Parameter provider wajib 'shopee' atau 'tiktok'.",
        code: "INVALID_MARKETPLACE_PROVIDER",
      });
    }
    const name = String(body.name || "").trim();
    const url = String(body.url || body.offerUrl || "").trim();
    if (!name) {
      return res.status(400).json({ error: "Nama produk wajib diisi.", code: "INVALID_NAME" });
    }
    if (!url) {
      return res.status(400).json({ error: "URL produk wajib diisi.", code: "INVALID_URL" });
    }

    try {
      const existingItems = await DataService.listAffiliateItems({ limit: 200 });
      const targetKey = normalizeUrlKey(url);
      const duplicate = existingItems.find((item) => normalizeUrlKey(item.url) === targetKey);
      if (duplicate && !body.force) {
        return res.status(409).json({
          error: `Link produk ini sudah ada di Daftar Link (#${duplicate.id} · ${duplicate.name}).`,
          code: "AFFILIATE_DUPLICATE_URL",
          existingItem: duplicate,
        });
      }

      let imagePath = null;
      let imageNotice = "";
      if (body.downloadImage !== false && body.imageUrl) {
        const downloaded = await downloadVerifiedMarketplaceImage(String(body.imageUrl));
        imagePath = downloaded.imagePath;
        imageNotice = downloaded.imageNotice;
      }

      const created = await DataService.createAffiliateItem({
        name: name.slice(0, 160),
        url,
        program: provider,
        commission: String(body.commission ?? body.commissionText ?? "").trim(),
        keywords: String(body.keywords ?? body.suggestedKeywords ?? "").trim(),
        talkingPoints: String(body.talkingPoints ?? "").trim(),
        disclosure: body.disclosure !== undefined ? String(body.disclosure).trim() : "#ad",
        imagePath,
        score: body.score !== undefined ? Number(body.score) : Number(body.suggestedScore ?? 75),
        status: "active",
      });

      return res.status(201).json({
        imported: true,
        item: created,
        ...(imageNotice ? { imageNotice } : {}),
      });
    } catch (error) {
      return handleError(res, error, "Gagal menyimpan produk marketplace ke Daftar Link.");
    }
  }
}

AffiliateMarketplaceController.downloadVerifiedMarketplaceImage = downloadVerifiedMarketplaceImage;
AffiliateMarketplaceController.isAllowedImageCdnHost = isAllowedImageCdnHost;

module.exports = AffiliateMarketplaceController;
