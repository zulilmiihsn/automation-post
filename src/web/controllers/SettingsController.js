require("dotenv").config({ quiet: true });
const DataService = require("../services/dataService");
const { getAIConfig } = require("../../services/aiProvider");
const envSecretsService = require("../../services/envSecretsService");
const shopeeAffiliateService = require("../../services/shopeeAffiliateService");
const tiktokShopService = require("../../services/tiktokShopService");
const youtubeService = require("../../services/youtubeService");

const NUMERIC_LIMITS = {
  max_retries: { min: 0, max: 10 },
  page_timeout: { min: 1000, max: 120000 },
  rate_limit_likes_per_day: { min: 0, max: 1000 },
  rate_limit_posts_per_day: { min: 0, max: 1000 },
  rate_limit_comments_per_day: { min: 0, max: 1000 },
  sundul_max_actions: { min: 1, max: 100 },
};
const BOOLEAN_KEYS = new Set([
  "headless_mode",
  "ai_chat_enabled",
  "anti_detect_enabled",
  "anti_detect_mouse",
]);
const TEXT_LIMITS = {
  scraper_account_id: 100,
  debug_account_id: 100,
  ai_model: 200,
  chat_enabled_accounts: 1000,
  anti_detect_viewport: 100,
  anti_detect_ua: 512,
};

function normalizeConfigValue(key, value) {
  if (value !== null && !["string", "number", "boolean"].includes(typeof value)) {
    return { error: "Nilai konfigurasi harus berupa teks atau angka." };
  }
  const normalized = String(value ?? "").trim();
  if (BOOLEAN_KEYS.has(key)) {
    if (["1", "true", "on"].includes(normalized.toLowerCase())) return { value: "1" };
    if (["0", "false", "off"].includes(normalized.toLowerCase())) return { value: "0" };
    return { error: "Nilai toggle harus aktif atau nonaktif." };
  }
  if (NUMERIC_LIMITS[key]) {
    if (normalized === "") return { value: "" };
    const number = Number(normalized);
    const { min, max } = NUMERIC_LIMITS[key];
    if (!Number.isSafeInteger(number) || number < min || number > max) {
      return { error: `Nilai harus berupa bilangan bulat antara ${min} dan ${max}.` };
    }
    return { value: String(number) };
  }
  const maxLength = TEXT_LIMITS[key];
  if (maxLength && normalized.length > maxLength) {
    return { error: `Nilai maksimal ${maxLength} karakter.` };
  }
  return { value: normalized };
}

class SettingsController {
  static async getConfig(_req, res) {
    const { FIELD_MAP, FIELD_CONFIG } = require("../../core/constants");
    const appConfig = DataService.getAppConfig();
    const heavyAI = getAIConfig("heavy");
    const lightAI = getAIConfig("light");
    res.json({
      FIELD_MAP,
      FIELD_CONFIG,
      ...appConfig,
      runtime_ai_models: {
        provider: heavyAI.provider,
        heavy: heavyAI.model,
        light: lightAI.model,
        credentials_configured: Boolean(heavyAI.apiKey && lightAI.apiKey),
      },
    });
  }

  static async setConfig(req, res) {
    try {
      const { key, value } = req.body || {};
      const ALLOWED_KEYS = [
        "scraper_account_id",
        "debug_account_id",
        "headless_mode",
        "max_retries",
        "page_timeout",
        "rate_limit_likes_per_day",
        "rate_limit_posts_per_day",
        "rate_limit_comments_per_day",
        "sundul_max_actions",
        "ai_chat_enabled",
        "ai_model",
        "chat_enabled_accounts",
        "anti_detect_enabled",
        "anti_detect_viewport",
        "anti_detect_ua",
        "anti_detect_mouse",
      ];
      if (!ALLOWED_KEYS.includes(key)) {
        return res.status(400).json({ error: "Config key tidak diizinkan" });
      }
      const result = normalizeConfigValue(key, value);
      if (result.error) return res.status(400).json({ error: result.error });
      DataService.setAppConfig(key, result.value);
      res.json({ success: true });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }

  static async getSecrets(_req, res) {
    try {
      return res.json(envSecretsService.getSafeSecretsSnapshot());
    } catch (err) {
      return res.status(500).json({ error: err?.message || "Gagal memuat pengaturan API." });
    }
  }

  static async updateSecrets(req, res) {
    try {
      const result = envSecretsService.updateSecrets(req.body || {});
      return res.json({ success: true, ...result });
    } catch (err) {
      const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      return res.status(status).json({
        error: err?.message || "Gagal menyimpan kredensial API.",
        ...(err?.code ? { code: err.code } : {}),
      });
    }
  }

  static async deleteSecret(req, res) {
    try {
      const result = envSecretsService.deleteSecret(req.params?.key || "");
      return res.json({ success: true, ...result });
    } catch (err) {
      const status = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
      return res.status(status).json({
        error: err?.message || "Gagal menghapus kredensial API.",
        ...(err?.code ? { code: err.code } : {}),
      });
    }
  }

  static async testSecretGroup(req, res) {
    const group = String(req.params?.group || "")
      .trim()
      .toLowerCase();
    const startedAt = Date.now();
    try {
      if (group === "shopee") {
        const result = await shopeeAffiliateService.searchProductOffers({
          keyword: "tas",
          limit: 1,
          page: 1,
          sortType: "relevant",
        });
        return res.json({
          ok: true,
          group,
          latencyMs: Date.now() - startedAt,
          message: `Terhubung (${result.items.length} sampel produk diterima).`,
        });
      }

      if (group === "tiktok") {
        const result = await tiktokShopService.searchProducts({ keyword: "a", pageSize: 1 });
        return res.json({
          ok: true,
          group,
          latencyMs: Date.now() - startedAt,
          message: `Terhubung (${result.totalCount} produk di katalog).`,
        });
      }

      if (group === "youtube") {
        const status = youtubeService.getStatus();
        if (!status.configured) {
          return res.status(503).json({
            ok: false,
            group,
            code: "YOUTUBE_NOT_CONFIGURED",
            error: "Client ID dan Client Secret YouTube belum lengkap.",
          });
        }
        const accounts = DataService.listYouTubeAccounts();
        const linked = accounts.filter((a) => a.linked).length;
        return res.json({
          ok: true,
          group,
          latencyMs: Date.now() - startedAt,
          message:
            linked > 0
              ? `Siap (${linked} channel terhubung).`
              : "Kredensial valid. Hubungkan channel di tab Akun -> YouTube.",
        });
      }

      if (group === "ai") {
        const cfg = getAIConfig("light");
        if (!cfg.apiKey) {
          return res.status(503).json({
            ok: false,
            group,
            code: "AI_NOT_CONFIGURED",
            error: `${cfg.apiKeyEnv} belum diisi.`,
          });
        }
        const base = String(cfg.baseURL || "").replace(/\/+$/, "");
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const resp = await fetch(`${base}/models`, {
            method: "GET",
            headers: { Authorization: `Bearer ${cfg.apiKey}` },
            signal: controller.signal,
          });
          if (!resp.ok) {
            return res.status(502).json({
              ok: false,
              group,
              error: `AI provider (${cfg.provider}) menolak key (HTTP ${resp.status}).`,
            });
          }
          return res.json({
            ok: true,
            group,
            latencyMs: Date.now() - startedAt,
            message: `${cfg.provider.toUpperCase()} aktif (${cfg.model}).`,
          });
        } finally {
          clearTimeout(timer);
        }
      }

      if (group === "supabase") {
        const url = String(process.env.SUPABASE_URL || "").trim();
        const key = String(process.env.SUPABASE_SERVICE_KEY || "").trim();
        if (!url || !key) {
          return res.status(503).json({
            ok: false,
            group,
            code: "SUPABASE_NOT_CONFIGURED",
            error: "SUPABASE_URL dan SUPABASE_SERVICE_KEY belum lengkap.",
          });
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const resp = await fetch(`${url.replace(/\/+$/, "")}/rest/v1/`, {
            method: "GET",
            headers: { apikey: key, Authorization: `Bearer ${key}` },
            signal: controller.signal,
          });
          if (!resp.ok) {
            return res.status(502).json({
              ok: false,
              group,
              error: `Supabase menolak kredensial (HTTP ${resp.status}).`,
            });
          }
          return res.json({
            ok: true,
            group,
            latencyMs: Date.now() - startedAt,
            message: "Supabase terhubung.",
          });
        } finally {
          clearTimeout(timer);
        }
      }

      return res.status(400).json({ ok: false, error: `Grup integrasi tidak dikenal: ${group}` });
    } catch (err) {
      const status =
        Number.isInteger(err?.statusCode) && err.statusCode >= 400 && err.statusCode < 600
          ? err.statusCode
          : 502;
      return res.status(status).json({
        ok: false,
        group,
        error: err?.message || "Tes koneksi gagal.",
        ...(err?.code ? { code: err.code } : {}),
      });
    }
  }
}

module.exports = SettingsController;
