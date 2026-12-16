// @ts-check
const crypto = require("node:crypto");

const DEFAULT_TIKTOK_API_BASE = "https://open-api.tiktokglobalshop.com";
const PRODUCT_SEARCH_PATH = "/product/202309/products/search";
const REQUEST_TIMEOUT_MS = 15000;

const ALLOWED_TIKTOK_API_HOSTS = ["open-api.tiktokglobalshop.com", "open-api.tiktokapis.com"];

/**
 * @param {string} message
 * @param {string} code
 * @param {number} statusCode
 */
function createServiceError(message, code, statusCode = 400) {
  /** @type {Error & { code?: string, statusCode?: number }} */
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

/**
 * @param {string} value
 */
function maskCredential(value) {
  const clean = String(value || "").trim();
  if (!clean) return "";
  if (clean.length <= 4) return "*".repeat(clean.length);
  return `${clean.slice(0, 2)}${"*".repeat(Math.min(8, clean.length - 4))}${clean.slice(-2)}`;
}

/**
 * @param {string} hostname
 */
function isAllowedTikTokApiHost(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase();
  if (!host) return false;
  return ALLOWED_TIKTOK_API_HOSTS.some((base) => host === base || host.endsWith(`.${base}`));
}

/**
 * @param {string} rawBase
 */
function resolveApiBase(rawBase) {
  const candidate = String(rawBase || "").trim() || DEFAULT_TIKTOK_API_BASE;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw createServiceError("TIKTOK_SHOP_API_BASE tidak valid.", "INVALID_TIKTOK_API_BASE", 500);
  }
  if (parsed.protocol !== "https:" || !isAllowedTikTokApiHost(parsed.hostname)) {
    throw createServiceError(
      "TIKTOK_SHOP_API_BASE wajib HTTPS pada domain resmi TikTok Shop Open API.",
      "INVALID_TIKTOK_API_BASE",
      500,
    );
  }
  return parsed.origin;
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
function readConfig(env = process.env) {
  const appKey = String(env.TIKTOK_SHOP_APP_KEY || "").trim();
  const appSecret = String(env.TIKTOK_SHOP_APP_SECRET || "").trim();
  const accessToken = String(env.TIKTOK_SHOP_ACCESS_TOKEN || "").trim();
  const shopCipher = String(env.TIKTOK_SHOP_CIPHER || "").trim();
  const rawBase = String(env.TIKTOK_SHOP_API_BASE || "").trim();
  let apiBase = DEFAULT_TIKTOK_API_BASE;
  let apiBaseError = "";
  if (rawBase) {
    try {
      apiBase = resolveApiBase(rawBase);
    } catch (err) {
      apiBaseError = err?.message || "Base URL TikTok Shop tidak valid.";
    }
  }
  const missingEnv = [];
  if (!appKey) missingEnv.push("TIKTOK_SHOP_APP_KEY");
  if (!appSecret) missingEnv.push("TIKTOK_SHOP_APP_SECRET");
  if (!accessToken) missingEnv.push("TIKTOK_SHOP_ACCESS_TOKEN");
  if (!shopCipher) missingEnv.push("TIKTOK_SHOP_CIPHER");
  return {
    appKey,
    appSecret,
    accessToken,
    shopCipher,
    apiBase,
    apiBaseError,
    missingEnv,
    configured: missingEnv.length === 0 && !apiBaseError,
  };
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
function getStatus(env = process.env) {
  const cfg = readConfig(env);
  return {
    provider: "tiktok",
    label: "TikTok Shop Open API",
    freeTier: true,
    configured: cfg.configured,
    apiBase: cfg.apiBase,
    appKeyMasked: maskCredential(cfg.appKey),
    hasShopCipher: Boolean(cfg.shopCipher),
    missingEnv: cfg.missingEnv,
    ...(cfg.apiBaseError ? { error: cfg.apiBaseError } : {}),
    docsUrl: "https://partner.tiktokshop.com/",
    setupHint:
      "Daftar gratis di TikTok Shop Partner Center untuk mendapatkan App Key, App Secret, Access Token, dan Shop Cipher, lalu isi TIKTOK_SHOP_* di file .env.",
  };
}

/**
 * TikTok Shop Open API v2 HMAC-SHA256 signing specification.
 * @param {{ appSecret: string, path: string, queryParams: Record<string, string | number>, bodyString?: string }} params
 */
function buildSignature({ appSecret, path, queryParams, bodyString = "" }) {
  const sortedKeys = Object.keys(queryParams || {})
    .filter((key) => key !== "sign" && key !== "access_token")
    .sort();
  let concatenated = "";
  for (const key of sortedKeys) {
    const val = queryParams[key];
    if (val === undefined || val === null || val === "") continue;
    concatenated += `${key}${String(val)}`;
  }
  const signString = `${appSecret}${path}${concatenated}${bodyString}${appSecret}`;
  return crypto.createHmac("sha256", appSecret).update(signString, "utf8").digest("hex");
}

/**
 * @param {number} value
 * @param {string} [currency]
 */
function formatPrice(value, currency = "IDR") {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return "";
  if (currency.toUpperCase() === "IDR") {
    return `Rp${Math.round(num).toLocaleString("id-ID")}`;
  }
  return `${currency.toUpperCase()} ${num.toLocaleString("en-US")}`;
}

/**
 * @param {string} title
 */
function deriveKeywords(title) {
  const tokens = String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 3);
  return [...new Set(tokens)].slice(0, 6).join(", ");
}

/**
 * @param {Record<string, any>} raw
 */
function normalizeTikTokProduct(raw) {
  const itemId = String(raw?.id || raw?.product_id || "").trim();
  const name = String(raw?.title || raw?.name || "")
    .trim()
    .slice(0, 160);
  const skus = Array.isArray(raw?.skus) ? raw.skus : [];
  const prices = skus
    .map((sku) => Number(sku?.price?.sale_price ?? sku?.price?.tax_exclusive_price ?? 0))
    .filter((n) => Number.isFinite(n) && n > 0);
  const currency = String(skus[0]?.price?.currency || raw?.currency || "IDR").trim();
  const priceMin = prices.length ? Math.min(...prices) : 0;
  const priceMax = prices.length ? Math.max(...prices) : 0;
  const priceText =
    priceMin > 0 && priceMax > priceMin
      ? `${formatPrice(priceMin, currency)} - ${formatPrice(priceMax, currency)}`
      : formatPrice(priceMin || priceMax, currency);

  const imageUrl = String(
    raw?.main_images?.[0]?.urls?.[0] || raw?.main_images?.[0]?.thumb_urls?.[0] || "",
  ).trim();
  const status = String(raw?.status || "").trim();
  const productUrl =
    String(raw?.share_link || raw?.product_url || "").trim() ||
    (itemId ? `https://shop.tiktok.com/view/product/${encodeURIComponent(itemId)}` : "");

  const commissionRaw = raw?.commission_rate ?? raw?.commission;
  const commissionText = commissionRaw ? String(commissionRaw).trim() : "";

  const talkingParts = [
    priceText ? `Harga ${priceText}` : "",
    status ? `Status ${status}` : "",
    skus.length > 0 ? `${skus.length} varian` : "",
  ].filter(Boolean);

  return {
    provider: "tiktok",
    itemId,
    name,
    shopName: String(raw?.shop_name || "").trim(),
    priceMin,
    priceMax,
    priceText,
    currency,
    commissionPercent: 0,
    commissionText,
    sales: Number(raw?.sales_count || 0) || 0,
    rating: Number(raw?.rating || 0) || 0,
    offerUrl: productUrl,
    productUrl,
    imageUrl,
    status,
    suggestedScore: status.toUpperCase() === "ACTIVATE" ? 75 : 60,
    suggestedKeywords: deriveKeywords(name),
    talkingPoints: talkingParts.join(" · "),
  };
}

/**
 * @param {{ keyword?: string, pageSize?: number, pageToken?: string }} options
 * @param {{ env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, nowMs?: () => number }} [deps]
 */
async function searchProducts(options = {}, deps = {}) {
  const env = deps.env || process.env;
  const cfg = readConfig(env);
  if (cfg.apiBaseError) {
    throw createServiceError(cfg.apiBaseError, "INVALID_TIKTOK_API_BASE", 500);
  }
  if (!cfg.configured) {
    throw createServiceError(
      `TikTok Shop Open API belum dikonfigurasi. Lengkapi ${cfg.missingEnv.join(", ")} di .env (gratis dari TikTok Shop Partner Center).`,
      "TIKTOK_SHOP_NOT_CONFIGURED",
      503,
    );
  }

  const keyword = String(options.keyword || "").trim();
  if (!keyword || keyword.length > 120) {
    throw createServiceError("Kata kunci pencarian wajib 1-120 karakter.", "INVALID_KEYWORD", 400);
  }
  const pageSize = Math.max(1, Math.min(30, Math.trunc(Number(options.pageSize) || 12)));
  const pageToken = String(options.pageToken || "").trim();

  const fetchFn = deps.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw createServiceError("Fetch runtime tidak tersedia.", "FETCH_UNAVAILABLE", 500);
  }

  const timestamp = Math.floor((deps.nowMs ? deps.nowMs() : Date.now()) / 1000);
  /** @type {Record<string, string | number>} */
  const queryParams = {
    app_key: cfg.appKey,
    page_size: pageSize,
    shop_cipher: cfg.shopCipher,
    timestamp,
  };
  if (pageToken) {
    queryParams.page_token = pageToken;
  }

  const bodyObj = {
    status: "ACTIVATE",
    title_keyword: keyword,
  };
  const bodyString = JSON.stringify(bodyObj);
  const sign = buildSignature({
    appSecret: cfg.appSecret,
    path: PRODUCT_SEARCH_PATH,
    queryParams,
    bodyString,
  });

  const url = new URL(`${cfg.apiBase}${PRODUCT_SEARCH_PATH}`);
  for (const [k, v] of Object.entries(queryParams)) {
    url.searchParams.set(k, String(v));
  }
  url.searchParams.set("sign", sign);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response;
  let text = "";
  try {
    response = await fetchFn(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tts-access-token": cfg.accessToken,
      },
      body: bodyString,
      signal: controller.signal,
    });
    text = await response.text();
  } catch (err) {
    if (err?.name === "AbortError") {
      throw createServiceError(
        "Request ke TikTok Shop Open API timeout (15 detik).",
        "TIKTOK_SHOP_TIMEOUT",
        504,
      );
    }
    throw createServiceError(
      `Gagal menghubungi TikTok Shop Open API: ${err?.message || "network error"}`,
      "TIKTOK_SHOP_NETWORK_ERROR",
      502,
    );
  } finally {
    clearTimeout(timer);
  }

  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw createServiceError(
      `Respon TikTok Shop Open API bukan JSON valid (HTTP ${response.status}).`,
      "TIKTOK_SHOP_INVALID_RESPONSE",
      502,
    );
  }

  if (!response.ok || (parsed && typeof parsed.code === "number" && parsed.code !== 0)) {
    const apiMsg = parsed?.message || `HTTP ${response.status}`;
    const codePart = typeof parsed?.code === "number" ? ` (${parsed.code})` : "";
    throw createServiceError(
      `TikTok Shop Open API gagal${codePart}: ${apiMsg}`,
      "TIKTOK_SHOP_API_ERROR",
      502,
    );
  }

  const rawProducts = Array.isArray(parsed?.data?.products) ? parsed.data.products : [];
  const items = rawProducts
    .map(normalizeTikTokProduct)
    .filter((item) => item.name && item.offerUrl);

  return {
    provider: "tiktok",
    keyword,
    pageSize,
    nextPageToken: String(parsed?.data?.next_page_token || ""),
    totalCount: Number(parsed?.data?.total_count ?? items.length),
    items,
  };
}

module.exports = {
  DEFAULT_TIKTOK_API_BASE,
  PRODUCT_SEARCH_PATH,
  buildSignature,
  getStatus,
  isAllowedTikTokApiHost,
  normalizeTikTokProduct,
  searchProducts,
};
