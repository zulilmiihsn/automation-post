// @ts-check
const crypto = require("node:crypto");

const DEFAULT_SHOPEE_ENDPOINT = "https://open-api.affiliate.shopee.co.id/graphql";
const REQUEST_TIMEOUT_MS = 15000;

const ALLOWED_SHOPEE_HOSTS = [
  "shopee.co.id",
  "s.shopee.co.id",
  "shope.ee",
  "shopee.com",
  "shopee.sg",
  "shopee.com.my",
  "shopee.co.th",
  "shopee.vn",
  "shopee.ph",
];

const SORT_TYPE_MAP = {
  relevant: 1,
  sales: 2,
  price_desc: 3,
  price_asc: 4,
  commission: 5,
};

const PRODUCT_OFFER_QUERY = `
query ProductOfferV2($keyword: String, $listType: Int, $sortType: Int, $page: Int, $limit: Int) {
  productOfferV2(keyword: $keyword, listType: $listType, sortType: $sortType, page: $page, limit: $limit) {
    nodes {
      itemId
      productName
      commissionRate
      sellerCommissionRate
      shopeeCommissionRate
      commission
      priceMin
      priceMax
      sales
      ratingStar
      shopName
      imageUrl
      productLink
      offerLink
    }
    pageInfo {
      page
      limit
      hasNextPage
    }
  }
}
`.trim();

const GENERATE_SHORT_LINK_MUTATION = `
mutation GenerateShortLink($input: ShortLinkInput!) {
  generateShortLink(input: $input) {
    shortLink
  }
}
`.trim();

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
function isAllowedShopeeHost(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase();
  if (!host) return false;
  return ALLOWED_SHOPEE_HOSTS.some((base) => host === base || host.endsWith(`.${base}`));
}

/**
 * @param {string} rawEndpoint
 */
function resolveEndpoint(rawEndpoint) {
  const candidate = String(rawEndpoint || "").trim() || DEFAULT_SHOPEE_ENDPOINT;
  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw createServiceError(
      "SHOPEE_AFFILIATE_ENDPOINT tidak valid.",
      "INVALID_SHOPEE_ENDPOINT",
      500,
    );
  }
  if (parsed.protocol !== "https:" || !isAllowedShopeeHost(parsed.hostname)) {
    throw createServiceError(
      "SHOPEE_AFFILIATE_ENDPOINT wajib HTTPS pada domain resmi Shopee.",
      "INVALID_SHOPEE_ENDPOINT",
      500,
    );
  }
  return parsed.toString();
}

/**
 * @param {string} rawUrl
 */
function assertValidShopeeOriginUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    throw createServiceError("URL produk Shopee wajib diisi.", "INVALID_SHOPEE_URL", 400);
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2000 || /\s/.test(trimmed)) {
    throw createServiceError("URL produk Shopee tidak valid.", "INVALID_SHOPEE_URL", 400);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw createServiceError("URL produk Shopee tidak valid.", "INVALID_SHOPEE_URL", 400);
  }
  if (parsed.protocol !== "https:" || !isAllowedShopeeHost(parsed.hostname)) {
    throw createServiceError(
      "URL wajib HTTPS dari domain resmi Shopee (mis. shopee.co.id / s.shopee.co.id / shope.ee).",
      "INVALID_SHOPEE_URL",
      400,
    );
  }
  return parsed.toString();
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
function readConfig(env = process.env) {
  const appId = String(env.SHOPEE_AFFILIATE_APP_ID || "").trim();
  const secret = String(env.SHOPEE_AFFILIATE_SECRET || "").trim();
  const rawEndpoint = String(env.SHOPEE_AFFILIATE_ENDPOINT || "").trim();
  let endpoint = DEFAULT_SHOPEE_ENDPOINT;
  let endpointError = "";
  if (rawEndpoint) {
    try {
      endpoint = resolveEndpoint(rawEndpoint);
    } catch (err) {
      endpointError = err?.message || "Endpoint Shopee tidak valid.";
    }
  }
  const missingEnv = [];
  if (!appId) missingEnv.push("SHOPEE_AFFILIATE_APP_ID");
  if (!secret) missingEnv.push("SHOPEE_AFFILIATE_SECRET");
  return {
    appId,
    secret,
    endpoint,
    endpointError,
    missingEnv,
    configured: missingEnv.length === 0 && !endpointError,
  };
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
function getStatus(env = process.env) {
  const cfg = readConfig(env);
  return {
    provider: "shopee",
    label: "Shopee Affiliate Open API",
    freeTier: true,
    configured: cfg.configured,
    endpoint: cfg.endpoint,
    appIdMasked: maskCredential(cfg.appId),
    missingEnv: cfg.missingEnv,
    ...(cfg.endpointError ? { error: cfg.endpointError } : {}),
    docsUrl: "https://affiliate.shopee.co.id/",
    setupHint:
      "Daftar gratis di Shopee Affiliate Indonesia -> menu Open API untuk mendapatkan AppID dan Secret, lalu isi SHOPEE_AFFILIATE_APP_ID dan SHOPEE_AFFILIATE_SECRET di file .env.",
  };
}

/**
 * @param {{ appId: string, secret: string, payload: string, timestamp: number }} params
 */
function buildAuthHeader({ appId, secret, payload, timestamp }) {
  const factor = `${appId}${timestamp}${payload}${secret}`;
  const signature = crypto.createHash("sha256").update(factor, "utf8").digest("hex");
  return `SHA256 Credential=${appId},Timestamp=${timestamp},Signature=${signature}`;
}

/**
 * @param {unknown} rawRate
 */
function normalizeCommissionPercent(rawRate) {
  const numeric = Number(rawRate);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  // Shopee GraphQL typically returns decimal (e.g. 0.085 = 8.5%), guard if already percentage > 1
  const percent = numeric <= 1 ? numeric * 100 : numeric;
  return Math.round(percent * 100) / 100;
}

/**
 * @param {number} value
 */
function formatRupiah(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return "";
  return `Rp${Math.round(num).toLocaleString("id-ID")}`;
}

/**
 * @param {string} name
 */
function deriveKeywordsFromTitle(name) {
  const stopWords = new Set([
    "dan",
    "atau",
    "yang",
    "untuk",
    "dengan",
    "dari",
    "murah",
    "promo",
    "gratis",
    "ongkir",
    "original",
    "ori",
    "cod",
    "terbaru",
    "termurah",
    "ready",
    "stock",
    "stok",
  ]);
  const tokens = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((word) => word.length >= 3 && !stopWords.has(word));
  return [...new Set(tokens)].slice(0, 6).join(", ");
}

/**
 * @param {{ commissionPercent: number, sales: number, rating: number }} metrics
 */
function computeSuggestedScore({ commissionPercent, sales, rating }) {
  let score = 45;
  score += Math.min(28, Math.round(commissionPercent * 2.2));
  if (sales >= 5000) score += 17;
  else if (sales >= 1000) score += 13;
  else if (sales >= 100) score += 8;
  else if (sales > 0) score += 4;
  if (rating >= 4.8) score += 10;
  else if (rating >= 4.5) score += 6;
  else if (rating >= 4.0) score += 3;
  return Math.max(0, Math.min(100, score));
}

/**
 * @param {Record<string, any>} node
 */
function normalizeShopeeOffer(node) {
  const name = String(node?.productName || "")
    .trim()
    .slice(0, 160);
  const commissionPercent = normalizeCommissionPercent(
    node?.commissionRate ?? node?.shopeeCommissionRate ?? node?.sellerCommissionRate,
  );
  const priceMin = Number(node?.priceMin || 0);
  const priceMax = Number(node?.priceMax || 0);
  const sales = Number(node?.sales || 0);
  const rating = Number(node?.ratingStar || 0);
  const shopName = String(node?.shopName || "").trim();
  const offerUrl = String(node?.offerLink || node?.productLink || "").trim();
  const productUrl = String(node?.productLink || node?.offerLink || "").trim();
  const imageUrl = String(node?.imageUrl || "").trim();

  const priceText =
    priceMin > 0 && priceMax > priceMin
      ? `${formatRupiah(priceMin)} - ${formatRupiah(priceMax)}`
      : formatRupiah(priceMin || priceMax);

  const commissionText = commissionPercent > 0 ? `${commissionPercent}%` : "";
  const talkingParts = [
    priceText ? `Harga ${priceText}` : "",
    sales > 0 ? `Terjual ${sales.toLocaleString("id-ID")}+` : "",
    rating > 0 ? `Rating ${rating.toFixed(1)}/5` : "",
    shopName ? `Toko: ${shopName}` : "",
  ].filter(Boolean);

  return {
    provider: "shopee",
    itemId: String(node?.itemId ?? ""),
    name,
    shopName,
    priceMin: Number.isFinite(priceMin) ? priceMin : 0,
    priceMax: Number.isFinite(priceMax) ? priceMax : 0,
    priceText,
    commissionPercent,
    commissionText,
    sales: Number.isFinite(sales) ? sales : 0,
    rating: Number.isFinite(rating) ? rating : 0,
    offerUrl,
    productUrl,
    imageUrl,
    suggestedScore: computeSuggestedScore({ commissionPercent, sales, rating }),
    suggestedKeywords: deriveKeywordsFromTitle(name),
    talkingPoints: talkingParts.join(" · "),
  };
}

/**
 * @param {{ query: string, variables: Record<string, any> }} graphqlBody
 * @param {{ env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, nowMs?: () => number }} [deps]
 */
async function executeGraphQL(graphqlBody, deps = {}) {
  const env = deps.env || process.env;
  const cfg = readConfig(env);
  if (cfg.endpointError) {
    throw createServiceError(cfg.endpointError, "INVALID_SHOPEE_ENDPOINT", 500);
  }
  if (!cfg.configured) {
    throw createServiceError(
      `Shopee Affiliate Open API belum dikonfigurasi. Lengkapi ${cfg.missingEnv.join(" dan ")} di .env (gratis dari Shopee Affiliate Indonesia -> Open API).`,
      "SHOPEE_AFFILIATE_NOT_CONFIGURED",
      503,
    );
  }

  const fetchFn = deps.fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw createServiceError("Fetch runtime tidak tersedia.", "FETCH_UNAVAILABLE", 500);
  }

  const payload = JSON.stringify(graphqlBody);
  const timestamp = Math.floor((deps.nowMs ? deps.nowMs() : Date.now()) / 1000);
  const authorization = buildAuthHeader({
    appId: cfg.appId,
    secret: cfg.secret,
    payload,
    timestamp,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response;
  let text = "";
  try {
    response = await fetchFn(cfg.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authorization,
      },
      body: payload,
      signal: controller.signal,
    });
    text = await response.text();
  } catch (err) {
    if (err?.name === "AbortError") {
      throw createServiceError(
        "Request ke Shopee Affiliate Open API timeout (15 detik).",
        "SHOPEE_AFFILIATE_TIMEOUT",
        504,
      );
    }
    throw createServiceError(
      `Gagal menghubungi Shopee Affiliate Open API: ${err?.message || "network error"}`,
      "SHOPEE_AFFILIATE_NETWORK_ERROR",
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
      `Respon Shopee Affiliate Open API bukan JSON valid (HTTP ${response.status}).`,
      "SHOPEE_AFFILIATE_INVALID_RESPONSE",
      502,
    );
  }

  if (!response.ok) {
    const apiMsg = parsed?.errors?.[0]?.message || parsed?.message || `HTTP ${response.status}`;
    throw createServiceError(
      `Shopee Affiliate Open API gagal: ${apiMsg}`,
      "SHOPEE_AFFILIATE_API_ERROR",
      response.status === 401 || response.status === 403 ? 502 : 502,
    );
  }

  if (Array.isArray(parsed?.errors) && parsed.errors.length > 0) {
    const first = parsed.errors[0];
    const codeSuffix = first?.extensions?.code ? ` (${first.extensions.code})` : "";
    throw createServiceError(
      `Shopee Affiliate Open API error${codeSuffix}: ${first?.message || "Permintaan ditolak"}`,
      "SHOPEE_AFFILIATE_GRAPHQL_ERROR",
      502,
    );
  }

  return parsed?.data || {};
}

/**
 * @param {string | number | undefined} rawSort
 */
function resolveSortType(rawSort) {
  if (typeof rawSort === "number" && Number.isInteger(rawSort) && rawSort >= 1 && rawSort <= 5) {
    return { key: String(rawSort), code: rawSort };
  }
  const clean = String(rawSort || "commission")
    .trim()
    .toLowerCase();
  if (Object.prototype.hasOwnProperty.call(SORT_TYPE_MAP, clean)) {
    return { key: clean, code: SORT_TYPE_MAP[clean] };
  }
  const asNum = Number(clean);
  if (Number.isInteger(asNum) && asNum >= 1 && asNum <= 5) {
    return { key: clean, code: asNum };
  }
  throw createServiceError(
    "Parameter sort wajib salah satu dari: commission, sales, relevant, price_desc, price_asc.",
    "INVALID_SORT_TYPE",
    400,
  );
}

/**
 * @param {{ keyword?: string, page?: number, limit?: number, sortType?: string | number }} options
 * @param {{ env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, nowMs?: () => number }} [deps]
 */
async function searchProductOffers(options = {}, deps = {}) {
  const keyword = String(options.keyword || "").trim();
  if (!keyword || keyword.length > 120) {
    throw createServiceError("Kata kunci pencarian wajib 1-120 karakter.", "INVALID_KEYWORD", 400);
  }
  const page = Math.max(1, Math.min(50, Math.trunc(Number(options.page) || 1)));
  const limit = Math.max(1, Math.min(30, Math.trunc(Number(options.limit) || 12)));
  const sort = resolveSortType(options.sortType);

  const data = await executeGraphQL(
    {
      query: PRODUCT_OFFER_QUERY,
      variables: {
        keyword,
        listType: 0,
        sortType: sort.code,
        page,
        limit,
      },
    },
    deps,
  );

  const offer = data?.productOfferV2;
  const nodes = Array.isArray(offer?.nodes) ? offer.nodes : [];
  const items = nodes.map(normalizeShopeeOffer).filter((item) => item.name && item.offerUrl);

  return {
    provider: "shopee",
    keyword,
    page: Number(offer?.pageInfo?.page || page),
    limit: Number(offer?.pageInfo?.limit || limit),
    sortType: sort.key,
    hasNextPage: Boolean(offer?.pageInfo?.hasNextPage),
    items,
  };
}

/**
 * @param {{ originUrl?: string, subIds?: string[] | string }} options
 * @param {{ env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, nowMs?: () => number }} [deps]
 */
async function generateShortLink(options = {}, deps = {}) {
  const originUrl = assertValidShopeeOriginUrl(options.originUrl || "");
  const rawList = Array.isArray(options.subIds)
    ? options.subIds
    : typeof options.subIds === "string"
      ? options.subIds.split(",")
      : [];
  const subIds = rawList
    .map((entry) =>
      String(entry || "")
        .trim()
        .replace(/[^a-zA-Z0-9_-]/g, "")
        .slice(0, 32),
    )
    .filter(Boolean)
    .slice(0, 5);

  const input = subIds.length > 0 ? { originUrl, subIds } : { originUrl };
  const data = await executeGraphQL(
    {
      query: GENERATE_SHORT_LINK_MUTATION,
      variables: { input },
    },
    deps,
  );

  const shortLink = String(data?.generateShortLink?.shortLink || "").trim();
  if (!shortLink) {
    throw createServiceError(
      "Shopee Affiliate Open API tidak mengembalikan shortLink.",
      "SHOPEE_SHORTLINK_EMPTY",
      502,
    );
  }

  return {
    provider: "shopee",
    originUrl,
    shortLink,
    subIds,
  };
}

module.exports = {
  DEFAULT_SHOPEE_ENDPOINT,
  SORT_TYPE_MAP,
  assertValidShopeeOriginUrl,
  buildAuthHeader,
  computeSuggestedScore,
  generateShortLink,
  getStatus,
  isAllowedShopeeHost,
  normalizeCommissionPercent,
  normalizeShopeeOffer,
  searchProductOffers,
};
