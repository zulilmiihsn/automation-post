#!/usr/bin/env node
/**
 * LarisPosting Local MCP Server (100% free, zero extra npm deps, JSON-RPC 2.0 over stdio).
 * Exposes Shopee Affiliate Open API, TikTok Shop Open API, and LarisPosting Affiliate Vault tools.
 *
 * Strictly fail-closed: never fabricates results when API credentials are missing.
 * Logs go to stderr only so stdout stays strictly valid JSON-RPC frames.
 */
const readline = require("node:readline");
const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });

const shopeeAffiliateService = require("../src/services/shopeeAffiliateService");
const tiktokShopService = require("../src/services/tiktokShopService");
const youtubeService = require("../src/services/youtubeService");
const youtubeStore = require("../src/web/services/youtubeStore");
const contentBankStore = require("../src/web/services/contentBankStore");
const { resolveAssetPath } = require("../src/utils/assetFiles");
const { normalizeUrlKey } = require("../src/utils/affiliateHelpers");

const SERVER_INFO = {
  name: "larisposting-affiliate-mcp",
  version: "1.0.0",
};
const PROTOCOL_VERSION = "2024-11-05";

const TOOLS = [
  {
    name: "affiliate_integrations_status",
    description:
      "Cek status konfigurasi gratis Shopee Affiliate Open API dan TikTok Shop Open API di LarisPosting.",
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "shopee_search_offers",
    description:
      "Cari produk dan komisi resmi dari Shopee Affiliate Open API Indonesia (gratis, butuh SHOPEE_AFFILIATE_APP_ID & SHOPEE_AFFILIATE_SECRET di .env).",
    inputSchema: {
      type: "object",
      properties: {
        keyword: { type: "string", description: "Kata kunci produk Shopee (1-120 karakter)." },
        sortType: {
          type: "string",
          enum: ["commission", "sales", "relevant", "price_desc", "price_asc"],
          description: "Urutan hasil (default: commission).",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 30,
          description: "Jumlah hasil (default 12).",
        },
        page: {
          type: "integer",
          minimum: 1,
          maximum: 50,
          description: "Nomor halaman (default 1).",
        },
      },
      required: ["keyword"],
      additionalProperties: false,
    },
  },
  {
    name: "shopee_generate_shortlink",
    description:
      "Ubah URL produk Shopee menjadi shortlink resmi Shopee Affiliate dengan tracking subIds opsional.",
    inputSchema: {
      type: "object",
      properties: {
        originUrl: { type: "string", description: "URL HTTPS produk resmi Shopee." },
        subIds: {
          type: "array",
          items: { type: "string" },
          maxItems: 5,
          description: "Maksimal 5 label subId pelacakan kampanye.",
        },
      },
      required: ["originUrl"],
      additionalProperties: false,
    },
  },
  {
    name: "tiktok_search_products",
    description:
      "Cari produk dari TikTok Shop Open API v2 (gratis via Partner Center, butuh TIKTOK_SHOP_* di .env).",
    inputSchema: {
      type: "object",
      properties: {
        keyword: { type: "string", description: "Kata kunci judul produk TikTok Shop." },
        pageSize: {
          type: "integer",
          minimum: 1,
          maximum: 30,
          description: "Jumlah hasil (default 12).",
        },
        pageToken: { type: "string", description: "Token halaman berikutnya (opsional)." },
      },
      required: ["keyword"],
      additionalProperties: false,
    },
  },
  {
    name: "affiliate_vault_list",
    description: "Ambil daftar link affiliate yang tersimpan di Affiliate Vault LarisPosting.",
    inputSchema: {
      type: "object",
      properties: {
        program: {
          type: "string",
          enum: ["shopee", "tiktok", "tokopedia", "lazada", "other"],
          description: "Filter program (opsional).",
        },
        status: {
          type: "string",
          enum: ["active", "paused", "archived"],
          description: "Filter status (opsional).",
        },
        limit: { type: "integer", minimum: 1, maximum: 200, description: "Batas jumlah item." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "affiliate_vault_import",
    description:
      "Simpan produk Shopee atau TikTok Shop langsung ke Affiliate Vault LarisPosting (cegah duplikat URL kecuali force=true).",
    inputSchema: {
      type: "object",
      properties: {
        provider: { type: "string", enum: ["shopee", "tiktok"] },
        name: { type: "string", description: "Nama produk (maks 160 karakter)." },
        url: { type: "string", description: "URL HTTPS affiliate/produk." },
        commission: { type: "string", description: "Info komisi (mis. 8.5%)." },
        keywords: { type: "string", description: "Kata kunci dipisah koma." },
        talkingPoints: { type: "string", description: "Poin jualan singkat." },
        disclosure: { type: "string", description: "Disclosure (default #ad)." },
        score: { type: "integer", minimum: 0, maximum: 100 },
        force: { type: "boolean", description: "Izinkan simpan meski URL sudah ada." },
      },
      required: ["provider", "name", "url"],
      additionalProperties: false,
    },
  },
  {
    name: "youtube_status",
    description: "Cek status konfigurasi gratis YouTube Data API v3 (OAuth2) di LarisPosting.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "youtube_accounts_list",
    description: "Daftar channel YouTube yang tersimpan di LarisPosting (tanpa token rahasia).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "youtube_upload_video",
    description:
      "Upload video YouTube reguler atau YouTube Shorts lewat YouTube Data API v3 (tanpa browser). Dukung jadwal native publishAt.",
    inputSchema: {
      type: "object",
      properties: {
        accountId: { type: "string", description: "ID channel YouTube (mis. yt_1)." },
        videoPath: {
          type: "string",
          description: "Path video lokal di assets/ (mis. /assets/vid.mp4).",
        },
        title: { type: "string", description: "Judul video (1-100 karakter)." },
        description: { type: "string", description: "Deskripsi video (maks 5000 karakter)." },
        format: {
          type: "string",
          enum: ["shorts", "video"],
          description: "Format Shorts atau Video reguler.",
        },
        privacyStatus: { type: "string", enum: ["private", "unlisted", "public"] },
        publishAt: { type: "string", description: "Jadwal tayang ISO-8601 UTC (opsional)." },
        tags: { type: "array", items: { type: "string" }, maxItems: 20 },
        thumbnailPath: { type: "string", description: "Path thumbnail opsional di assets/." },
      },
      required: ["accountId", "videoPath", "title"],
      additionalProperties: false,
    },
  },
];

async function executeToolCall(name, args = {}, deps = {}) {
  const shopee = deps.shopeeAffiliateService || shopeeAffiliateService;
  const tiktok = deps.tiktokShopService || tiktokShopService;
  const ytService = deps.youtubeService || youtubeService;
  const ytStore = deps.youtubeStore || youtubeStore;
  const store = deps.contentBankStore || contentBankStore;

  if (name === "affiliate_integrations_status") {
    return {
      shopee: shopee.getStatus(),
      tiktok: tiktok.getStatus(),
    };
  }
  if (name === "shopee_search_offers") {
    return shopee.searchProductOffers({
      keyword: args.keyword,
      sortType: args.sortType || "commission",
      limit: args.limit || 12,
      page: args.page || 1,
    });
  }
  if (name === "shopee_generate_shortlink") {
    return shopee.generateShortLink({
      originUrl: args.originUrl,
      subIds: args.subIds || [],
    });
  }
  if (name === "tiktok_search_products") {
    return tiktok.searchProducts({
      keyword: args.keyword,
      pageSize: args.pageSize || 12,
      pageToken: args.pageToken || "",
    });
  }
  if (name === "affiliate_vault_list") {
    return store.listAffiliateItems({
      program: args.program || null,
      status: args.status || null,
      limit: args.limit || 100,
    });
  }
  if (name === "affiliate_vault_import") {
    const provider = String(args.provider || "")
      .trim()
      .toLowerCase();
    if (provider !== "shopee" && provider !== "tiktok") {
      throw new Error("provider wajib 'shopee' atau 'tiktok'.");
    }
    const existing = store.listAffiliateItems({ limit: 200 });
    const targetKey = normalizeUrlKey(args.url);
    const duplicate = existing.find((item) => normalizeUrlKey(item.url) === targetKey);
    if (duplicate && !args.force) {
      throw new Error(`Link sudah ada di Affiliate Vault (#${duplicate.id} · ${duplicate.name}).`);
    }
    const created = store.createAffiliateItem({
      name: args.name,
      url: args.url,
      program: provider,
      commission: args.commission || "",
      keywords: args.keywords || "",
      talkingPoints: args.talkingPoints || "",
      disclosure: args.disclosure !== undefined ? args.disclosure : "#ad",
      score: args.score !== undefined ? Number(args.score) : 75,
      status: "active",
    });
    return { imported: true, item: created };
  }
  if (name === "youtube_status") {
    return ytService.getStatus();
  }
  if (name === "youtube_accounts_list") {
    return ytStore.listYouTubeAccounts();
  }
  if (name === "youtube_upload_video") {
    const resolvedVideo = resolveAssetPath(args.videoPath, { mustExist: true, videoOnly: true });
    if (!resolvedVideo) {
      throw new Error(
        "videoPath wajib file video valid (.mp4/.mov/.webm) di dalam folder assets/.",
      );
    }
    const resolvedThumb = args.thumbnailPath
      ? resolveAssetPath(args.thumbnailPath, { mustExist: true, imageOnly: true })
      : null;
    const accessToken = await ytService.ensureFreshAccessToken(args.accountId);
    const uploadRow = ytStore.recordYouTubeUpload({
      accountId: args.accountId,
      title: args.title,
      description: args.description || "",
      format: args.format || "shorts",
      privacyStatus: args.privacyStatus || "private",
      publishAt: args.publishAt || null,
      videoPath: args.videoPath,
      thumbnailPath: args.thumbnailPath || null,
      status: "uploading",
    });
    try {
      const uploaded = await ytService.uploadVideo({
        accessToken,
        videoFilePath: resolvedVideo,
        title: args.title,
        description: args.description || "",
        tags: args.tags || [],
        privacyStatus: args.privacyStatus || "private",
        publishAt: args.publishAt || null,
        format: args.format || "shorts",
        thumbnailFilePath: resolvedThumb,
      });
      ytStore.finishYouTubeUpload(uploadRow.id, {
        status: uploaded.publishAt ? "scheduled" : "published",
        videoId: uploaded.videoId,
        videoUrl: uploaded.videoUrl,
        error: uploaded.thumbnailWarning || null,
      });
      return { ok: true, ...uploaded };
    } catch (err) {
      ytStore.finishYouTubeUpload(uploadRow.id, {
        status: "failed",
        error: err?.message || "Upload YouTube gagal.",
      });
      throw err;
    }
  }
  throw new Error(`Tool tidak dikenal: ${name}`);
}

async function handleJsonRpcMessage(message, deps = {}) {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0") {
    return {
      jsonrpc: "2.0",
      id: message?.id ?? null,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" },
    };
  }

  const { id, method, params } = message;
  // Notifications have no id and require no response
  if (id === undefined) return null;

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  }

  if (method === "tools/call") {
    const toolName = String(params?.name || "").trim();
    const toolArgs =
      params?.arguments && typeof params.arguments === "object" ? params.arguments : {};
    try {
      const data = await executeToolCall(toolName, toolArgs, deps);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          isError: false,
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  error: err?.message || "Tool execution failed",
                  ...(err?.code ? { code: err.code } : {}),
                },
                null,
                2,
              ),
            },
          ],
          isError: true,
        },
      };
    }
  }

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

function startStdioServer() {
  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      process.stdout.write(
        `${JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } })}\n`,
      );
      return;
    }
    const response = await handleJsonRpcMessage(parsed);
    if (response) {
      process.stdout.write(`${JSON.stringify(response)}\n`);
    }
  });
}

if (require.main === module) {
  startStdioServer();
}

module.exports = {
  PROTOCOL_VERSION,
  SERVER_INFO,
  TOOLS,
  executeToolCall,
  handleJsonRpcMessage,
  startStdioServer,
};
