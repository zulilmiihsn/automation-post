// @ts-check
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { isAllowedShopeeHost } = require("./shopeeAffiliateService");
const { isAllowedTikTokApiHost } = require("./tiktokShopService");
const { maskCredential } = require("../utils/affiliateHelpers");

const DEFAULT_ENV_PATH = path.join(__dirname, "../../.env");
const CONTROL_OR_NEWLINE_PATTERN = /[\r\n\x00-\x1f\x7f]/;
const MAX_VALUE_LENGTH = 512;

/**
 * @typedef {{
 *   key: string,
 *   group: "shopee" | "tiktok" | "youtube" | "ai" | "supabase",
 *   label: string,
 *   placeholder: string,
 *   isSecret: boolean,
 *   optional?: boolean,
 *   options?: string[],
 *   validate?: (value: string) => void
 * }} SecretFieldSpec
 */

/**
 * @param {string} message
 * @param {string} [code]
 * @param {number} [statusCode]
 */
function createSecretError(message, code = "INVALID_SECRET_INPUT", statusCode = 400) {
  /** @type {Error & { code?: string, statusCode?: number }} */
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

/**
 * @param {string} value
 * @param {(hostname: string) => boolean} hostCheck
 * @param {string} label
 */
function assertHttpsHostUrl(value, hostCheck, label) {
  if (!value) return;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw createSecretError(`${label} tidak valid.`, "INVALID_ENDPOINT_URL", 400);
  }
  if (parsed.protocol !== "https:" || !hostCheck(parsed.hostname)) {
    throw createSecretError(
      `${label} wajib HTTPS pada domain resmi yang diizinkan.`,
      "INVALID_ENDPOINT_URL",
      400,
    );
  }
}

/** @type {readonly SecretFieldSpec[]} */
const SECRET_SPECS = Object.freeze([
  {
    key: "SHOPEE_AFFILIATE_APP_ID",
    group: "shopee",
    label: "App ID",
    placeholder: "Contoh: 1730000123",
    isSecret: false,
  },
  {
    key: "SHOPEE_AFFILIATE_SECRET",
    group: "shopee",
    label: "App Secret",
    placeholder: "Masukkan Secret dari Shopee Affiliate Open API",
    isSecret: true,
  },
  {
    key: "SHOPEE_AFFILIATE_ENDPOINT",
    group: "shopee",
    label: "Endpoint GraphQL (opsional)",
    placeholder: "https://open-api.affiliate.shopee.co.id/graphql",
    isSecret: false,
    optional: true,
    validate: (val) => assertHttpsHostUrl(val, isAllowedShopeeHost, "SHOPEE_AFFILIATE_ENDPOINT"),
  },
  {
    key: "TIKTOK_SHOP_APP_KEY",
    group: "tiktok",
    label: "App Key",
    placeholder: "Masukkan App Key dari TikTok Shop Partner Center",
    isSecret: false,
  },
  {
    key: "TIKTOK_SHOP_APP_SECRET",
    group: "tiktok",
    label: "App Secret",
    placeholder: "Masukkan App Secret",
    isSecret: true,
  },
  {
    key: "TIKTOK_SHOP_ACCESS_TOKEN",
    group: "tiktok",
    label: "Access Token",
    placeholder: "Masukkan Access Token TikTok Shop",
    isSecret: true,
  },
  {
    key: "TIKTOK_SHOP_CIPHER",
    group: "tiktok",
    label: "Shop Cipher",
    placeholder: "Contoh: ROW_...",
    isSecret: false,
  },
  {
    key: "TIKTOK_SHOP_API_BASE",
    group: "tiktok",
    label: "API Base URL (opsional)",
    placeholder: "https://open-api.tiktokglobalshop.com",
    isSecret: false,
    optional: true,
    validate: (val) => assertHttpsHostUrl(val, isAllowedTikTokApiHost, "TIKTOK_SHOP_API_BASE"),
  },
  {
    key: "YOUTUBE_CLIENT_ID",
    group: "youtube",
    label: "Google OAuth Client ID",
    placeholder: "xxxx.apps.googleusercontent.com",
    isSecret: false,
  },
  {
    key: "YOUTUBE_CLIENT_SECRET",
    group: "youtube",
    label: "Google OAuth Client Secret",
    placeholder: "GOCSPX-...",
    isSecret: true,
  },
  {
    key: "YOUTUBE_REDIRECT_URI",
    group: "youtube",
    label: "OAuth Redirect URI (opsional)",
    placeholder: "http://127.0.0.1:3000/api/youtube/oauth/callback",
    isSecret: false,
    optional: true,
    validate: (val) => {
      if (!val) return;
      let parsed;
      try {
        parsed = new URL(val);
      } catch {
        throw createSecretError("YOUTUBE_REDIRECT_URI tidak valid.", "INVALID_ENDPOINT_URL", 400);
      }
      const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
      if (!isLoopback || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
        throw createSecretError(
          "YOUTUBE_REDIRECT_URI wajib localhost/127.0.0.1.",
          "INVALID_ENDPOINT_URL",
          400,
        );
      }
    },
  },
  {
    key: "AI_PROVIDER",
    group: "ai",
    label: "Penyedia AI Utama",
    placeholder: "groq atau nvidia",
    isSecret: false,
    optional: true,
    options: ["groq", "nvidia"],
    validate: (val) => {
      if (val && val !== "groq" && val !== "nvidia") {
        throw createSecretError("AI_PROVIDER wajib 'groq' atau 'nvidia'.", "INVALID_AI_PROVIDER");
      }
    },
  },
  {
    key: "GROQ_API_KEY",
    group: "ai",
    label: "Groq API Key",
    placeholder: "gsk_...",
    isSecret: true,
  },
  {
    key: "NVIDIA_API_KEY",
    group: "ai",
    label: "NVIDIA API Key",
    placeholder: "nvapi-...",
    isSecret: true,
    optional: true,
  },
  {
    key: "SUPABASE_URL",
    group: "supabase",
    label: "Supabase URL",
    placeholder: "https://xxxx.supabase.co",
    isSecret: false,
    optional: true,
    validate: (val) =>
      assertHttpsHostUrl(
        val,
        (host) => host.endsWith(".supabase.co") || host.endsWith(".supabase.in"),
        "SUPABASE_URL",
      ),
  },
  {
    key: "SUPABASE_SERVICE_KEY",
    group: "supabase",
    label: "Supabase Service Key",
    placeholder: "eyJ...",
    isSecret: true,
    optional: true,
  },
]);

const SPEC_BY_KEY = new Map(SECRET_SPECS.map((spec) => [spec.key, spec]));

const GROUP_META = Object.freeze([
  {
    id: "shopee",
    title: "Shopee Affiliate Open API",
    description:
      "Gratis dari Shopee Affiliate Indonesia -> menu Open API. Dipakai untuk cari produk, komisi, dan buat shortlink resmi.",
    docsUrl: "https://affiliate.shopee.co.id/",
    requiredKeys: ["SHOPEE_AFFILIATE_APP_ID", "SHOPEE_AFFILIATE_SECRET"],
  },
  {
    id: "tiktok",
    title: "TikTok Shop Open API",
    description:
      "Gratis via TikTok Shop Partner Center. Dipakai untuk cari katalog produk TikTok Shop langsung dari tab Affiliate.",
    docsUrl: "https://partner.tiktokshop.com/",
    requiredKeys: [
      "TIKTOK_SHOP_APP_KEY",
      "TIKTOK_SHOP_APP_SECRET",
      "TIKTOK_SHOP_ACCESS_TOKEN",
      "TIKTOK_SHOP_CIPHER",
    ],
  },
  {
    id: "youtube",
    title: "YouTube Data API v3 (Video & Shorts)",
    description:
      "Gratis dari Google Cloud Console (OAuth 2.0 Web Client). Upload Video & Shorts tanpa browser, dukung jadwal native YouTube.",
    docsUrl: "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
    requiredKeys: ["YOUTUBE_CLIENT_ID", "YOUTUBE_CLIENT_SECRET"],
  },
  {
    id: "ai",
    title: "AI Engine (Draf, Riset & Balas Chat)",
    description:
      "API key untuk AI pembuat draf affiliate, postingan, dan asisten balasan chat (Groq / NVIDIA Build).",
    docsUrl: "https://console.groq.com/",
    requiredKeys: ["GROQ_API_KEY"],
  },
  {
    id: "supabase",
    title: "Katalog Publik (Supabase)",
    description: "Opsional. Hanya dipakai jika menyinkronkan etalase produk ke Supabase.",
    docsUrl: "https://supabase.com/",
    requiredKeys: ["SUPABASE_URL", "SUPABASE_SERVICE_KEY"],
  },
]);

/**
 * @param {string} raw
 */
function formatEnvValue(raw) {
  const clean = String(raw || "");
  if (/[\s#"']/.test(clean)) {
    const escaped = clean.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return clean;
}

/**
 * Updates or deletes keys inside raw .env text while preserving comments and unrelated keys.
 * @param {string} existingContent
 * @param {Map<string, string | null>} mutations key -> value (or null to remove)
 */
function applyEnvMutations(existingContent, mutations) {
  const eol = existingContent.includes("\r\n") ? "\r\n" : "\n";
  const lines = existingContent ? existingContent.split(/\r?\n/) : [];
  const handled = new Set();
  const outputLines = [];

  for (const line of lines) {
    const match = line.match(/^\s*(?:export\s+)?([A-Z0-9_]+)\s*=/);
    if (match && mutations.has(match[1])) {
      const key = match[1];
      const nextVal = mutations.get(key);
      if (!handled.has(key)) {
        handled.add(key);
        if (nextVal !== null && nextVal !== "") {
          outputLines.push(`${key}=${formatEnvValue(nextVal)}`);
        }
      }
      continue;
    }
    outputLines.push(line);
  }

  for (const [key, nextVal] of mutations.entries()) {
    if (handled.has(key) || nextVal === null || nextVal === "") continue;
    outputLines.push(`${key}=${formatEnvValue(nextVal)}`);
  }

  const trimmedEnd = outputLines.join(eol).replace(/(?:\r?\n)+$/, "");
  return trimmedEnd ? `${trimmedEnd}${eol}` : "";
}

/**
 * @param {string} envPath
 * @param {string} content
 */
function atomicWriteFileSync(envPath, content) {
  const dir = path.dirname(envPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = path.join(dir, `.env.tmp-${crypto.randomUUID()}`);
  try {
    fs.writeFileSync(tempPath, content, { encoding: "utf8", mode: 0o600 });
    fs.renameSync(tempPath, envPath);
  } catch (err) {
    try {
      fs.unlinkSync(tempPath);
    } catch {
      // ignore cleanup error if temp file was never created
    }
    throw err;
  }
}

/**
 * Returns write-only safe snapshot for UI. Raw secrets are NEVER returned.
 * @param {{ env?: NodeJS.ProcessEnv }} [options]
 */
function getSafeSecretsSnapshot(options = {}) {
  const env = options.env || process.env;
  const groups = GROUP_META.map((group) => {
    const fields = SECRET_SPECS.filter((spec) => spec.group === group.id).map((spec) => {
      const raw = String(env[spec.key] || "").trim();
      const configured = Boolean(raw);
      return {
        key: spec.key,
        label: spec.label,
        placeholder: spec.placeholder,
        isSecret: spec.isSecret,
        optional: Boolean(spec.optional),
        ...(spec.options ? { options: spec.options } : {}),
        configured,
        maskedValue: configured ? maskCredential(raw) : "",
        value: !spec.isSecret ? raw : "",
      };
    });

    const configured =
      group.id === "ai"
        ? Boolean(String(env.GROQ_API_KEY || "").trim() || String(env.NVIDIA_API_KEY || "").trim())
        : group.requiredKeys.every((key) => Boolean(String(env[key] || "").trim()));

    return {
      id: group.id,
      title: group.title,
      description: group.description,
      docsUrl: group.docsUrl,
      configured,
      fields,
    };
  });

  return { groups };
}

/**
 * Validates and persists allowlisted key updates into .env and live process.env.
 * Blank string for secret fields is ignored unless explicitly passed in clearKeys.
 * @param {{ values?: Record<string, unknown>, clearKeys?: string[] }} payload
 * @param {{ envPath?: string, env?: NodeJS.ProcessEnv }} [options]
 */
function updateSecrets(payload = {}, options = {}) {
  if (!payload || typeof payload !== "object") {
    throw createSecretError("Payload pengaturan API tidak valid.");
  }
  const values = payload.values && typeof payload.values === "object" ? payload.values : {};
  const clearKeys = Array.isArray(payload.clearKeys) ? payload.clearKeys : [];
  /** @type {Map<string, string | null>} */
  const mutations = new Map();

  for (const rawKey of clearKeys) {
    const key = String(rawKey || "").trim();
    if (!SPEC_BY_KEY.has(key)) {
      throw createSecretError(`Key tidak diizinkan: ${key}`, "DISALLOWED_SECRET_KEY", 400);
    }
    mutations.set(key, null);
  }

  for (const [rawKey, rawVal] of Object.entries(values)) {
    const key = String(rawKey || "").trim();
    const spec = SPEC_BY_KEY.get(key);
    if (!spec) {
      throw createSecretError(`Key tidak diizinkan: ${key}`, "DISALLOWED_SECRET_KEY", 400);
    }
    if (rawVal === undefined || rawVal === null) continue;
    if (typeof rawVal !== "string") {
      throw createSecretError(`Nilai untuk ${key} harus berupa teks.`);
    }
    const clean = rawVal.trim();
    if (CONTROL_OR_NEWLINE_PATTERN.test(clean)) {
      throw createSecretError(
        `Nilai ${key} tidak boleh mengandung karakter baris baru atau karakter kontrol.`,
      );
    }
    if (clean.length > MAX_VALUE_LENGTH) {
      throw createSecretError(`Nilai ${key} maksimal ${MAX_VALUE_LENGTH} karakter.`);
    }
    // Leaving a secret input blank preserves the existing secret
    if (spec.isSecret && clean === "") continue;

    if (spec.validate) spec.validate(clean);
    mutations.set(key, clean === "" ? null : clean);
  }

  const envPath = options.envPath || DEFAULT_ENV_PATH;
  const targetEnv = options.env || process.env;

  if (mutations.size > 0) {
    const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
    const nextContent = applyEnvMutations(existing, mutations);
    atomicWriteFileSync(envPath, nextContent);

    for (const [key, nextVal] of mutations.entries()) {
      if (nextVal === null) {
        delete targetEnv[key];
      } else {
        targetEnv[key] = nextVal;
      }
    }
  }

  return {
    updatedKeys: [...mutations.keys()],
    ...getSafeSecretsSnapshot({ env: targetEnv }),
  };
}

/**
 * Removes a single allowlisted key from .env and process.env.
 * @param {string} key
 * @param {{ envPath?: string, env?: NodeJS.ProcessEnv }} [options]
 */
function deleteSecret(key, options = {}) {
  const cleanKey = String(key || "").trim();
  if (!SPEC_BY_KEY.has(cleanKey)) {
    throw createSecretError(`Key tidak diizinkan: ${cleanKey}`, "DISALLOWED_SECRET_KEY", 400);
  }
  return updateSecrets({ clearKeys: [cleanKey] }, options);
}

module.exports = {
  DEFAULT_ENV_PATH,
  GROUP_META,
  SECRET_SPECS,
  applyEnvMutations,
  deleteSecret,
  getSafeSecretsSnapshot,
  maskValue: maskCredential,
  updateSecrets,
};
