#!/usr/bin/env node
/**
 * LarisPosting — Terminal AI Agent CLI Toolkit
 *
 * Clean, zero-dependency command-line interface over the local HTTP API
 * (http://127.0.0.1:3000/api/*) for terminal AI agents (Claude Code, Codex,
 * OpenCode, Antigravity, Gemini CLI) and human power users.
 *
 * Enforces all project safety invariants:
 * - Strictly localhost only
 * - Checks GET /api/automation-status before browser actions (fail-closed)
 * - Routes all mutations/sends through Express controllers (atomic SQLite locks)
 */

const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_BASE_URL = "http://127.0.0.1:3000";

function resolveBaseUrl() {
  const raw = String(
    process.env.LARISPOSTING_URL || process.env.AUTOMATION_POST_URL || DEFAULT_BASE_URL,
  ).trim();
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`LARISPOSTING_URL tidak valid: ${raw}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    throw new Error(`Refusing non-localhost base URL: ${raw}`);
  }
  return parsed.origin;
}

const BOOLEAN_FLAGS = new Set(["help", "create", "force", "queue", "dry-run", "headless"]);

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const stripped = token.slice(2);
    const eqIdx = stripped.indexOf("=");
    if (eqIdx !== -1) {
      flags[stripped.slice(0, eqIdx)] = stripped.slice(eqIdx + 1);
    } else if (BOOLEAN_FLAGS.has(stripped)) {
      flags[stripped] = true;
    } else if (i + 1 < argv.length && !argv[i + 1].startsWith("--")) {
      flags[stripped] = argv[i + 1];
      i += 1;
    } else {
      flags[stripped] = true;
    }
  }
  return { positional, flags };
}

function parseJsonInput(flags, flagName = "json", fileFlag = "json-file") {
  if (flags[fileFlag]) {
    const filePath = path.resolve(String(flags[fileFlag]));
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  }
  if (flags[flagName]) {
    return JSON.parse(String(flags[flagName]));
  }
  return null;
}

function parseJsonFlag(value, label) {
  if (value === undefined || value === null || value === "") return undefined;
  try {
    return JSON.parse(String(value));
  } catch (error) {
    throw new Error(`Flag --${label} harus JSON valid: ${error.message}`);
  }
}

function requireFlag(flags, key, hint) {
  const value = flags[key];
  if (value === undefined || value === null || value === "" || value === true) {
    throw new Error(`Wajib isi --${key}${hint ? ` (${hint})` : ""}`);
  }
  return String(value);
}

async function apiRequest(method, endpoint, body) {
  const baseUrl = resolveBaseUrl();
  const url = `${baseUrl}${endpoint}`;
  const init = { method, headers: {} };
  if (body !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    const err = new Error(
      `Server LarisPosting tidak aktif di ${baseUrl}. Jalankan dulu: node src/web/server.js (${error.message})`,
    );
    err.exitCode = 3;
    throw err;
  }
  const text = await response.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }
  if (!response.ok) {
    const message =
      (data && (data.error || data.message)) || `HTTP ${response.status} ${response.statusText}`;
    const err = new Error(`[HTTP ${response.status}] ${message}`);
    err.status = response.status;
    err.payload = data;
    err.exitCode = response.status === 409 ? 2 : 1;
    throw err;
  }
  return data;
}

async function ensureQueueIdle() {
  const status = await apiRequest("GET", "/api/automation-status");
  if (status && status.isAnyRunning) {
    const running = Array.isArray(status.runningModes) ? status.runningModes.join(", ") : "unknown";
    const err = new Error(
      `Queue browser sedang sibuk (${running}). Tunggu selesai atau hentikan dulu (fb stop).`,
    );
    err.exitCode = 2;
    err.payload = status;
    throw err;
  }
  return status;
}

function detectMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  throw new Error(`Format gambar tidak didukung: ${ext} (gunakan jpg/png/webp/gif)`);
}

async function uploadImage(filePath) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`File tidak ditemukan: ${resolved}`);
  }
  const mime = detectMimeType(resolved);
  const buffer = fs.readFileSync(resolved);
  const form = new FormData();
  form.append("photos", new Blob([buffer], { type: mime }), path.basename(resolved));
  const baseUrl = resolveBaseUrl();
  const response = await fetch(`${baseUrl}/api/upload`, { method: "POST", body: form });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(`[HTTP ${response.status}] ${data.error || "Upload gagal"}`);
  }
  const files = Array.isArray(data.files) ? data.files : [];
  return {
    ...data,
    imagePaths: files.map((file) => `/assets/${file}`),
    imagePath: files[0] ? `/assets/${files[0]}` : null,
  };
}

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function printHelp() {
  const lines = [
    "LarisPosting CLI — Toolkit untuk Terminal AI Agent",
    "",
    "Cara pakai: node scripts/agent-cli.js <perintah> [sub] [--opsi=nilai]",
    "Base URL  : http://127.0.0.1:3000 (override via LARISPOSTING_URL)",
    "",
    "SYSTEM & AKUN:",
    "  status                                    Cek server, antrean browser, & ringkasan akun",
    "  manifest                                  Ambil JSON manifest endpoint (/api/agent-manifest)",
    "  stores                                    Daftar Toko / Brand",
    "  accounts [facebook|threads|instagram|x]   Daftar akun & status login",
    "  upload <path-gambar>                      Upload foto lokal -> dapat /assets/... untuk post",
    "",
    "MODE JUALAN (PRODUK & TOKO):",
    "  products list [--store=<id>]              Daftar produk (opsional filter per toko)",
    "  products get <id>                         Detail 1 produk",
    "  products create --title=... --price=... [--desc=...] [--category=...] [--condition=...] [--store=<id>] [--json='...']",
    "  products update <id> --json='...' | --json-file=...",
    "  products delete <id>                      Pindah produk ke sampah",
    "",
    "MODE BANK POST (GROWTH):",
    "  presets list                              Daftar paket akun",
    '  presets create --name=... --targets=\'[{"channel":"threads","accountId":"..."}]\'',
    "  posts list [--status=...]                 Daftar post di Bank Post (space=growth)",
    "  posts create --title=... --text=... [--image=/assets/...] [--targets='[...]'] [--json-file=...]",
    "  posts publish <targetId>                  Publish 1 target sekarang (cek antrean dulu)",
    "  posts cancel <targetId>                   Batalkan jadwal target",
    "  posts delete <id>                         Hapus item post",
    "",
    "MODE AFFILIATE:",
    "  affiliate list                            Daftar link affiliate (urut skor)",
    "  affiliate create --name=... --url=... [--program=shopee] [--commission=...] [--score=85] [--notes=...]",
    "  affiliate update <id> --json='...' | --json-file=...",
    "  affiliate delete <id>                     Hapus link affiliate",
    "  affiliate draft <itemId> [--playbook=post|comment|quote|dm] [--channel=threads|x|instagram] [--context=...]",
    "  affiliate queue                           Daftar antrean post affiliate",
    "  affiliate research <url> [--create]       Cari tahu produk dari link (judul, program, kata kunci, poin jual). --create langsung simpan; tanpa itu mode cek saja",
    "  affiliate today [--limit=3] [--channel=threads] [--playbook=post] [--queue]  Rekomendasi link terbaik hari ini + draft AI (queue opsional)",
    "  affiliate hunt <itemId> [--channel=threads|x] [--account=<id>] [--playbook=comment|quote] [--limit=3] [--queue]  Cari postingan target, skor niat beli, buatkan komentar/quote",
    "",
    "INBOX & DM (4 KANAL: facebook | threads | instagram | x):",
    "  inbox <channel> [--account=<id>]          Daftar percakapan tersimpan",
    "  messages <channel> <threadKey>            Baca pesan di 1 percakapan",
    "  sync-inbox <channel> [--account=<id>]     Sinkron chat terbaru via browser (1 browser/waktu)",
    "  send-dm <channel> --account=<id> [--thread=<keyOrUrl>] [--user=<username>] --text=...",
    "",
    "SOSMED LANGSUNG & RISET:",
    "  threads preview <listingId>               Preview post Threads untuk produk",
    "  threads post --account=<id> --listing=<id> [--topic=...]",
    "  threads search --account=<id> --query=... Cari posting Threads berdasarkan kata kunci",
    "  threads searches --account=<id>           Ambil hasil pencarian Threads terakhir",
    "  x preview <listingId>                     Preview post X (<= 280 karakter)",
    "  x post --account=<id> --listing=<id>      Posting produk ke X",
    "  x search --account=<id> --query=... [--limit=15]",
    "  x searches [--account=<id>]               Daftar pencarian X tersimpan",
    "  x results <searchId>                      Hasil tweet dari 1 pencarian X",
    "  x reply --account=<id> --url=... --text=... Balas 1 post X",
    "  ig preview <listingId>                    Preview post Instagram",
    "  ig post --account=<id> --listing=<id>     Posting produk ke Instagram (wajib foto)",
    "  fb run <marketplace|viral|sundul|comment> [--account=<id>] [--url=...]",
    "  fb stop                                   Hentikan semua otomasi berjalan",
  ];
  process.stdout.write(`${lines.join("\n")}\n`);
}

async function handleStatus() {
  const [health, automation, fb, threads, ig, x, stores] = await Promise.all([
    apiRequest("GET", "/api/health"),
    apiRequest("GET", "/api/automation-status"),
    apiRequest("GET", "/api/accounts").catch(() => []),
    apiRequest("GET", "/api/threads/accounts").catch(() => []),
    apiRequest("GET", "/api/instagram/accounts").catch(() => []),
    apiRequest("GET", "/api/x/accounts").catch(() => []),
    apiRequest("GET", "/api/groups").catch(() => []),
  ]);
  const summarize = (rows) => {
    const list = Array.isArray(rows) ? rows : [];
    return { total: list.length, linked: list.filter((item) => item.linked).length };
  };
  return {
    server: health,
    queue: automation,
    stores: Array.isArray(stores) ? stores.length : 0,
    accounts: {
      facebook: summarize(fb),
      threads: summarize(threads),
      instagram: summarize(ig),
      x: summarize(x),
    },
  };
}

async function handleAccounts(channel) {
  const map = {
    facebook: "/api/accounts",
    threads: "/api/threads/accounts",
    instagram: "/api/instagram/accounts",
    x: "/api/x/accounts",
  };
  if (channel) {
    const endpoint = map[channel];
    if (!endpoint) throw new Error(`Channel tidak dikenal: ${channel}`);
    return apiRequest("GET", endpoint);
  }
  const [facebook, threads, instagram, x] = await Promise.all([
    apiRequest("GET", map.facebook).catch(() => []),
    apiRequest("GET", map.threads).catch(() => []),
    apiRequest("GET", map.instagram).catch(() => []),
    apiRequest("GET", map.x).catch(() => []),
  ]);
  return { facebook, threads, instagram, x };
}

async function handleProducts(sub, rest, flags) {
  if (!sub || sub === "list") {
    const listings = await apiRequest("GET", "/api/listings");
    if (!flags.store) return listings;
    const groups = await apiRequest("GET", "/api/groups");
    const group = (groups || []).find((g) => String(g.id) === String(flags.store));
    if (!group) throw new Error(`Toko #${flags.store} tidak ditemukan.`);
    const ids = new Set(group.listings || []);
    return (listings || []).filter((item) => ids.has(item.id));
  }
  if (sub === "get") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID produk: products get <id>");
    const listings = await apiRequest("GET", "/api/listings");
    const found = (listings || []).find((item) => String(item.id) === String(id));
    if (!found) throw new Error(`Produk #${id} tidak ditemukan.`);
    return found;
  }
  if (sub === "create") {
    const raw = parseJsonInput(flags);
    const payload = raw || {
      title: requireFlag(flags, "title"),
      price: Number(flags.price || 0),
      description: String(flags.desc || flags.description || ""),
      category: String(flags.category || ""),
      condition: String(flags.condition || "Bekas - Baik"),
      photos: flags.photos ? parseJsonFlag(flags.photos, "photos") : [],
      isActive: true,
      postMarketplace: flags.marketplace !== "false",
      autoFeed: flags.share === "true",
    };
    const created = await apiRequest("POST", "/api/listings", payload);
    if (flags.store && created && created.id) {
      await apiRequest("POST", `/api/groups/${encodeURIComponent(String(flags.store))}/listings`, {
        listingId: created.id,
      });
    }
    return created;
  }
  if (sub === "update") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID produk: products update <id> --json='...'");
    const body = parseJsonInput(flags);
    if (!body) throw new Error("Wajib isi --json atau --json-file");
    return apiRequest("PUT", `/api/listings/${encodeURIComponent(id)}`, body);
  }
  if (sub === "delete") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID produk: products delete <id>");
    return apiRequest("POST", "/api/listings/trash", { ids: [Number(id)] });
  }
  throw new Error(`Sub-command products tidak dikenal: ${sub}`);
}

async function handlePosts(sub, rest, flags) {
  if (!sub || sub === "list") {
    const space = flags.space === "affiliate" ? "affiliate" : "growth";
    const items = await apiRequest("GET", `/api/content-bank?space=${space}`);
    if (!flags.status) return items;
    const want = String(flags.status).toLowerCase();
    return (items || []).filter((item) => String(item.status || "draft").toLowerCase() === want);
  }
  if (sub === "create") {
    const raw = parseJsonInput(flags);
    const payload = raw || {
      space: flags.space === "affiliate" ? "affiliate" : "growth",
      title: String(flags.title || ""),
      text: requireFlag(flags, "text"),
      imagePath: flags.image ? String(flags.image) : null,
      pillar: flags.pillar ? String(flags.pillar) : "",
      affiliateItemId: flags["affiliate-id"] ? Number(flags["affiliate-id"]) : null,
      targets: parseJsonFlag(flags.targets, "targets") || [],
    };
    return apiRequest("POST", "/api/content-bank", payload);
  }
  if (sub === "publish") {
    const targetId = rest[0];
    if (!targetId) throw new Error("Isi targetId: posts publish <targetId>");
    await ensureQueueIdle();
    return apiRequest("POST", `/api/content-bank/targets/${encodeURIComponent(targetId)}/publish`);
  }
  if (sub === "cancel") {
    const targetId = rest[0];
    if (!targetId) throw new Error("Isi targetId: posts cancel <targetId>");
    return apiRequest("POST", `/api/content-bank/targets/${encodeURIComponent(targetId)}/cancel`);
  }
  if (sub === "delete") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID post: posts delete <id>");
    return apiRequest("DELETE", `/api/content-bank/${encodeURIComponent(id)}`);
  }
  throw new Error(`Sub-command posts tidak dikenal: ${sub}`);
}

async function handlePresets(sub, flags) {
  if (!sub || sub === "list") return apiRequest("GET", "/api/account-presets");
  if (sub === "create") {
    const raw = parseJsonInput(flags);
    const payload = raw || {
      name: requireFlag(flags, "name"),
      targets: parseJsonFlag(requireFlag(flags, "targets"), "targets"),
    };
    return apiRequest("POST", "/api/account-presets", payload);
  }
  throw new Error(`Sub-command presets tidak dikenal: ${sub}`);
}

const AFFILIATE_PLAYBOOK_LABELS = { post: "Post", comment: "Komentar", quote: "Quote", dm: "DM" };
const AFFILIATE_CHANNEL_ACCOUNTS = {
  threads: "/api/threads/accounts",
  x: "/api/x/accounts",
  instagram: "/api/instagram/accounts",
  facebook: "/api/accounts",
};
const AFFILIATE_STOP_WORDS = new Set(
  "dan yang untuk dengan dari ke di ini itu adalah ada atau tidak akan bisa lebih sangat juga pada oleh sebagai dapat murah promo diskon gratis sale jual beli produk termurah the and for with".split(
    " ",
  ),
);
const AFFILIATE_INTENT_WORDS = [
  "harga",
  "berapa",
  "ready",
  "masih",
  "spill",
  "link",
  "beli",
  "order",
  "cara",
  "rekomendasi",
  "mau",
  "cari",
  "gas",
  "cod",
  "checkout",
  "stok",
  "ada",
  "tanya",
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function clampAffiliateScore(value, fallback = 50) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.min(100, Math.max(0, Math.round(num))) : fallback;
}

function decodeHtmlEntities(text) {
  return String(text || "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));
}

function metaContent(html, keys) {
  for (const key of keys) {
    const pattern = new RegExp(
      `<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*?(?:property|name)=["']${key}["']`,
      "i",
    );
    const match = html.match(pattern);
    const value = match?.[1] || match?.[2];
    if (value) return decodeHtmlEntities(value).trim();
  }
  return "";
}

function extractJsonLdProduct(html) {
  const blocks = [
    ...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi),
  ];
  for (const block of blocks) {
    let parsed;
    try {
      parsed = JSON.parse(block[1].trim());
    } catch {
      continue;
    }
    const queue = [...(Array.isArray(parsed) ? parsed : [parsed])];
    while (queue.length) {
      const node = queue.shift();
      if (!node || typeof node !== "object") continue;
      if (Array.isArray(node["@graph"])) queue.push(...node["@graph"]);
      const types = Array.isArray(node["@type"]) ? node["@type"] : [node["@type"]];
      if (types.includes("Product")) return node;
    }
  }
  return null;
}

function detectAffiliateProgram(urlStr) {
  let host = "";
  try {
    host = new URL(urlStr).hostname.toLowerCase();
  } catch {
    return "other";
  }
  if (host.includes("shopee")) return "shopee";
  if (host.includes("tiktok")) return "tiktok";
  if (host.includes("tokopedia")) return "tokopedia";
  if (host.includes("lazada")) return "lazada";
  return "other";
}

function deriveAffiliateKeywords(text, max = 6) {
  const seen = new Set();
  const out = [];
  for (const word of String(text || "")
    .toLowerCase()
    .match(/[a-z0-9]+/g) || []) {
    if (word.length < 3 || AFFILIATE_STOP_WORDS.has(word) || seen.has(word)) continue;
    seen.add(word);
    out.push(word);
    if (out.length >= max) break;
  }
  return out.join(", ");
}

function cleanAffiliateProductName(raw) {
  const clean = decodeHtmlEntities(raw || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  const parts = clean
    .split(/\s+[|\-–—]\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const head = parts.length && parts[0].length >= 8 ? parts[0] : clean;
  return head.slice(0, 120);
}

function deriveAffiliateTalkingPoints(description) {
  const clean = decodeHtmlEntities(description || "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean
    .split(/(?<=[.!?])\s+/)
    .slice(0, 2)
    .join(" ")
    .slice(0, 300);
}

const MAX_RESEARCH_REDIRECTS = 5;
const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;

function isBlockedExternalHost(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host) || /^0\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  if (/^(?:fe80|fc|fd)[0-9a-f]*:/i.test(host)) return true;
  return false;
}

function isSafeExternalHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    if (isBlockedExternalHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function getWitaDateKey(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input);
  if (!Number.isFinite(date.getTime())) return "";
  return new Date(date.getTime() + WITA_OFFSET_MS).toISOString().slice(0, 10);
}

function parseSqlTimestampMs(raw) {
  const text = String(raw || "").trim();
  if (!text) return Number.NaN;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(text)) {
    return Date.parse(`${text.replace(" ", "T")}Z`);
  }
  return Date.parse(text);
}

function extractXSearchResults(response) {
  if (Array.isArray(response)) return response;
  if (response && Array.isArray(response.results)) return response.results;
  return [];
}

async function fetchExternalHtmlSafely(startUrl, fetchImpl = fetch) {
  let currentUrl = startUrl;
  const headers = {
    "user-agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    accept: "text/html,application/xhtml+xml",
  };
  for (let hop = 0; hop <= MAX_RESEARCH_REDIRECTS; hop += 1) {
    if (!isSafeExternalHttpsUrl(currentUrl)) {
      throw new Error(
        `URL tujuan ditolak (wajib HTTPS publik, bukan host internal): ${currentUrl}`,
      );
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    let response;
    try {
      response = await fetchImpl(currentUrl, {
        redirect: "manual",
        signal: controller.signal,
        headers,
      });
    } finally {
      clearTimeout(timer);
    }
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers?.get?.("location");
      if (!location) throw new Error(`Redirect tanpa header Location (HTTP ${response.status}).`);
      if (hop === MAX_RESEARCH_REDIRECTS) {
        throw new Error("Terlalu banyak redirect pada link affiliate.");
      }
      currentUrl = new URL(location, currentUrl).toString();
      continue;
    }
    if (!response.ok) {
      throw new Error(`Gagal mengambil halaman produk (HTTP ${response.status}).`);
    }
    const html = (await response.text()).slice(0, 600000);
    return { html, finalUrl: response.url || currentUrl };
  }
  throw new Error("Terlalu banyak redirect pada link affiliate.");
}

async function researchAffiliateUrl(rawUrl, flags = {}, fetchImpl = fetch) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || "").trim());
  } catch {
    throw new Error("URL affiliate tidak valid.");
  }
  if (!isSafeExternalHttpsUrl(parsed.toString())) {
    throw new Error("URL affiliate wajib HTTPS publik (bukan localhost/IP privat).");
  }
  const originalUrl = parsed.toString();
  const { html, finalUrl } = await fetchExternalHtmlSafely(originalUrl, fetchImpl);
  const ld = extractJsonLdProduct(html);
  const title =
    metaContent(html, ["og:title", "twitter:title"]) ||
    String(ld?.name || "") ||
    html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1] ||
    "";
  const description =
    metaContent(html, ["og:description", "twitter:description", "description"]) ||
    String(ld?.description || "");
  const imageRaw = ld?.image;
  const image =
    metaContent(html, ["og:image", "twitter:image"]) ||
    (Array.isArray(imageRaw) ? imageRaw[0] : imageRaw) ||
    "";
  const detectedProgram =
    detectAffiliateProgram(originalUrl) !== "other"
      ? detectAffiliateProgram(originalUrl)
      : detectAffiliateProgram(finalUrl);
  const name = cleanAffiliateProductName(title) || new URL(finalUrl).hostname.replace(/^www\./, "");
  return {
    name,
    url: originalUrl,
    resolvedUrl: finalUrl,
    program: typeof flags.program === "string" && flags.program ? flags.program : detectedProgram,
    commission: typeof flags.commission === "string" ? flags.commission : "",
    keywords: deriveAffiliateKeywords(`${name} ${description}`),
    talkingPoints: deriveAffiliateTalkingPoints(description),
    disclosure: typeof flags.disclosure === "string" && flags.disclosure ? flags.disclosure : "#ad",
    score: flags.score !== undefined && flags.score !== true ? Number(flags.score) : 50,
    imageUrl: typeof image === "string" ? image : "",
    sourceTitle: decodeHtmlEntities(title).trim(),
  };
}

function scoreAffiliateForToday(item, queuedTodayIds) {
  const reasons = [];
  const breakdown = { priority: clampAffiliateScore(item?.score, 50) };
  let total = breakdown.priority;
  const commission = String(item?.commission || "").trim();
  const pct = commission.match(/(\d+(?:[.,]\d+)?)\s*%/);
  let commissionBonus = 0;
  if (pct) commissionBonus = Math.min(20, Math.round(Number(pct[1].replace(",", "."))));
  else if (/rp/i.test(commission)) commissionBonus = 5;
  breakdown.commission = commissionBonus;
  total += commissionBonus;
  if (commissionBonus) reasons.push(`komisi ${commission} (+${commissionBonus})`);
  const hasImage = Boolean(
    item?.image_path || item?.imagePath || item?.image_url || item?.imageUrl,
  );
  breakdown.image = hasImage ? 10 : 0;
  total += breakdown.image;
  if (hasImage) reasons.push("ada foto produk (+10)");
  breakdown.talkingPoints = item?.talking_points || item?.talkingPoints ? 10 : 0;
  total += breakdown.talkingPoints;
  if (breakdown.talkingPoints) reasons.push("poin jual lengkap (+10)");
  breakdown.keywords = item?.keywords ? 5 : 0;
  total += breakdown.keywords;
  if (breakdown.keywords) reasons.push("ada kata kunci (+5)");
  const createdMs = parseSqlTimestampMs(item?.created_at);
  breakdown.freshness = 0;
  if (Number.isFinite(createdMs)) {
    const ageDays = (Date.now() - createdMs) / 86400000;
    if (ageDays <= 7) {
      breakdown.freshness = 5;
      reasons.push("baru ditambahkan (+5)");
    } else if (ageDays > 30) {
      breakdown.freshness = -10;
      reasons.push("sudah lama tersimpan (-10)");
    }
  }
  total += breakdown.freshness;
  breakdown.queuedToday = queuedTodayIds.has(String(item?.id)) ? -25 : 0;
  total += breakdown.queuedToday;
  if (breakdown.queuedToday) reasons.push("sudah diantrekan hari ini (-25)");
  return { total: Math.min(100, Math.max(0, Math.round(total))), reasons, breakdown };
}

async function resolveChannelAccount(channel, explicitAccountId = "") {
  const endpoint = AFFILIATE_CHANNEL_ACCOUNTS[channel];
  if (!endpoint) return null;
  const rows = await apiRequest("GET", endpoint).catch(() => []);
  const list = Array.isArray(rows) ? rows : [];
  if (explicitAccountId) {
    const found = list.find((row) => String(row.id) === String(explicitAccountId));
    if (!found) {
      throw new Error(`Akun ${channel} dengan ID "${explicitAccountId}" tidak ditemukan.`);
    }
    return found;
  }
  const activeLinked = list.find(
    (row) =>
      (row.linked === true || row.linked === 1) &&
      row.is_active !== false &&
      row.is_active !== 0 &&
      row.isActive !== false &&
      row.isActive !== 0,
  );
  return activeLinked || list.find((row) => row.linked === true || row.linked === 1) || null;
}

async function handleAffiliateResearch(rest, flags) {
  const rawUrl = rest[0] || flags.url;
  if (!rawUrl) throw new Error("Isi URL affiliate: affiliate research <url>");
  const proposal = await researchAffiliateUrl(rawUrl, flags);
  const items = await apiRequest("GET", "/api/affiliate/items").catch(() => []);
  const existing = (Array.isArray(items) ? items : []).find(
    (item) =>
      String(item.url || "") === proposal.url ||
      (proposal.resolvedUrl && String(item.url || "") === proposal.resolvedUrl),
  );
  if (existing && !flags.force) return { exists: true, item: existing, proposal };
  if (flags.create) {
    const created = await apiRequest("POST", "/api/affiliate/items", {
      name: proposal.name,
      url: proposal.url,
      program: proposal.program,
      commission: proposal.commission,
      keywords: proposal.keywords,
      talkingPoints: proposal.talkingPoints,
      disclosure: proposal.disclosure,
      score: proposal.score,
    });
    return { created, proposal };
  }
  return { proposal, note: "Mode cek saja. Tambah --create untuk menyimpan ke Daftar Link." };
}

async function handleAffiliateToday(flags) {
  const channel = String(flags.channel || "threads").toLowerCase();
  if (!Object.hasOwn(AFFILIATE_CHANNEL_ACCOUNTS, channel))
    throw new Error("Channel today wajib: threads | x | instagram | facebook.");
  const playbook = String(flags.playbook || "post").toLowerCase();
  if (!Object.hasOwn(AFFILIATE_PLAYBOOK_LABELS, playbook))
    throw new Error("Playbook wajib: post | comment | quote | dm.");
  const limit = Math.min(10, Math.max(1, Number(flags.limit) || 3));
  const items = await apiRequest("GET", "/api/affiliate/items");
  const queue = await apiRequest("GET", "/api/content-bank?space=affiliate").catch(() => []);
  const todayWita = getWitaDateKey(new Date());
  const queuedTodayIds = new Set();
  for (const row of Array.isArray(queue) ? queue : []) {
    const affId = row.affiliateItemId ?? row.affiliate_item_id;
    const createdMs = parseSqlTimestampMs(row.created_at || row.createdAt);
    const createdToday = Number.isFinite(createdMs) && getWitaDateKey(createdMs) === todayWita;
    if (affId !== undefined && affId !== null && createdToday) queuedTodayIds.add(String(affId));
  }
  const ranked = (Array.isArray(items) ? items : [])
    .map((item) => ({ item, ...scoreAffiliateForToday(item, queuedTodayIds) }))
    .sort((a, b) => b.total - a.total);
  const picked = [];
  const usedPrograms = new Set();
  for (const entry of ranked) {
    if (picked.length >= limit) break;
    const program = String(entry.item.program || "other").toLowerCase();
    if (usedPrograms.has(program)) continue;
    usedPrograms.add(program);
    picked.push(entry);
  }
  for (const entry of ranked) {
    if (picked.length >= limit) break;
    if (!picked.includes(entry)) picked.push(entry);
  }
  const explicitAccount = typeof flags.account === "string" && flags.account ? flags.account : "";
  const account = await resolveChannelAccount(channel, explicitAccount);
  const picks = [];
  for (const [index, entry] of picked.entries()) {
    const pick = {
      rank: index + 1,
      itemId: entry.item.id,
      name: entry.item.name,
      program: entry.item.program || "",
      commission: entry.item.commission || "",
      score: entry.total,
      reasons: entry.reasons,
      breakdown: entry.breakdown,
      accountId: account?.id || null,
    };
    try {
      const draftRes = await apiRequest("POST", "/api/affiliate/draft", {
        affiliateItemId: Number(entry.item.id),
        playbook,
        channel,
        contextText: "",
      });
      pick.draft = {
        text: draftRes?.draft || "",
        charCount: draftRes?.charCount ?? String(draftRes?.draft || "").length,
        maxChars: draftRes?.maxChars ?? null,
      };
      if (flags.queue && pick.draft.text) {
        const localImage = entry.item.image_path || entry.item.imagePath || null;
        let targets = [];
        if (playbook !== "post") {
          pick.queueWarning = `Playbook ${playbook} disimpan sebagai draft tanpa target auto-publish feed.`;
        } else if (channel === "facebook") {
          pick.queueWarning =
            "Auto-publish Bank Konten belum mendukung Facebook; disimpan sebagai draft tanpa target.";
        } else if (channel === "instagram" && !localImage) {
          pick.queueWarning =
            "Instagram wajib foto lokal; disimpan sebagai draft tanpa target. Upload foto dulu sebelum publish.";
        } else if (account?.id) {
          targets = [
            {
              channel,
              accountId: String(account.id),
              scheduledAt: typeof flags.scheduledAt === "string" ? flags.scheduledAt : null,
            },
          ];
        }
        const created = await apiRequest("POST", "/api/content-bank", {
          space: "affiliate",
          title: `${entry.item.name} · ${AFFILIATE_PLAYBOOK_LABELS[playbook]}`,
          text: pick.draft.text,
          imagePath: localImage,
          affiliateItemId: Number(entry.item.id),
          pillar: playbook,
          targets,
        });
        pick.queuedItemId = created?.id ?? null;
      }
    } catch (error) {
      pick.error = error?.message || String(error);
    }
    picks.push(pick);
  }
  return {
    generatedAt: new Date().toISOString(),
    dateWita: todayWita,
    channel,
    playbook,
    considered: ranked.length,
    ...(ranked.length === 0
      ? { note: "Belum ada link affiliate. Tambah dulu pakai affiliate research --create." }
      : {}),
    picks,
  };
}

function scoreAffiliateCandidate(text, queries) {
  const lower = String(text || "").toLowerCase();
  const matchedKeywords = [];
  const matchedIntent = [];
  const terms = new Set();
  for (const query of queries) {
    for (const word of String(query)
      .toLowerCase()
      .match(/[a-z0-9]+/g) || []) {
      if (word.length >= 3) terms.add(word);
    }
  }
  let score = 0;
  for (const term of terms) {
    if (lower.includes(term)) {
      score += 3;
      matchedKeywords.push(term);
    }
  }
  for (const word of AFFILIATE_INTENT_WORDS) {
    if (new RegExp(`\\b${word}\\b`).test(lower)) {
      score += 2;
      matchedIntent.push(word);
    }
  }
  if (lower.length > 40) score += 1;
  const reasons = [];
  if (matchedKeywords.length) reasons.push(`kata kunci: ${matchedKeywords.slice(0, 5).join(", ")}`);
  if (matchedIntent.length) reasons.push(`niat beli: ${matchedIntent.slice(0, 5).join(", ")}`);
  return { score, reasons };
}

async function handleAffiliateHunt(rest, flags) {
  const itemId = rest[0];
  if (!itemId) throw new Error("Isi itemId: affiliate hunt <itemId>");
  const channel = String(flags.channel || "threads").toLowerCase();
  if (!["threads", "x"].includes(channel)) throw new Error("Channel hunt wajib: threads | x.");
  const playbook = String(flags.playbook || "comment").toLowerCase();
  if (!["comment", "quote"].includes(playbook))
    throw new Error("Playbook hunt wajib: comment | quote.");
  const limit = Math.min(10, Math.max(1, Number(flags.limit) || 3));
  const items = await apiRequest("GET", "/api/affiliate/items");
  const item = (Array.isArray(items) ? items : []).find((row) => String(row.id) === String(itemId));
  if (!item) throw new Error(`Affiliate item ${itemId} tidak ditemukan.`);
  const queries = String(item.keywords || "")
    .split(/[,\n]/)
    .map((q) => q.trim())
    .filter(Boolean)
    .slice(0, 3);
  if (!queries.length) {
    const derived = deriveAffiliateKeywords(item.name, 3)
      .split(",")
      .map((q) => q.trim())
      .filter(Boolean);
    queries.push(...derived);
  }
  if (!queries.length)
    throw new Error("Item tidak punya kata kunci dan nama terlalu pendek untuk dicari.");
  const explicitAccount = typeof flags.account === "string" && flags.account ? flags.account : "";
  const account = await resolveChannelAccount(channel, explicitAccount);
  if (!account?.id || !(account.linked === true || account.linked === 1)) {
    throw new Error(`Belum ada akun ${channel} yang login.`);
  }
  const ownUsername = String(account.username || "")
    .replace(/^@/, "")
    .toLowerCase();
  const byUrl = new Map();
  const errors = [];
  if (channel === "threads") {
    for (const query of queries) {
      try {
        await ensureQueueIdle();
        const started = await apiRequest("POST", "/api/threads/searches", {
          accountId: String(account.id),
          source: "search",
          targetType: "home",
          query,
        });
        const searchId = started?.id;
        if (!searchId) {
          errors.push({ query, error: "Server tidak mengembalikan ID pencarian Threads." });
          continue;
        }
        let searchResult = null;
        for (let attempt = 0; attempt < 30; attempt += 1) {
          await sleep(3000);
          searchResult = await apiRequest(
            "GET",
            `/api/threads/searches/${encodeURIComponent(String(searchId))}`,
          ).catch(() => null);
          if (searchResult?.status === "completed" || searchResult?.status === "failed") break;
        }
        if (!searchResult || searchResult.status !== "completed") {
          errors.push({
            query,
            error: `Pencarian Threads #${searchId} belum selesai (status: ${searchResult?.status || "timeout"})`,
          });
          continue;
        }
        const rows = searchResult.results || searchResult.items || searchResult.rows || [];
        for (const row of Array.isArray(rows) ? rows : []) {
          const postUrl = row.post_url || row.postUrl || row.href || row.url || "";
          const author = String(row.author || "").replace(/^@/, "");
          const text = String(row.body || row.text || "").trim();
          if (postUrl && text && !byUrl.has(postUrl)) byUrl.set(postUrl, { postUrl, author, text });
        }
      } catch (error) {
        errors.push({ query, error: error?.message || String(error) });
      }
    }
  } else {
    for (const query of queries.slice(0, 2)) {
      try {
        await ensureQueueIdle();
        const searchRes = await apiRequest("POST", "/api/x/search", {
          accountId: String(account.id),
          query,
          limit: 15,
        });
        const rows = extractXSearchResults(searchRes);
        for (const row of rows) {
          const postUrl = row.postUrl || row.post_url || row.href || row.url || "";
          const author = String(row.author || "").replace(/^@/, "");
          const text = String(row.text || row.body || "").trim();
          if (postUrl && text && !byUrl.has(postUrl)) byUrl.set(postUrl, { postUrl, author, text });
        }
      } catch (error) {
        errors.push({ query, error: error?.message || String(error) });
      }
    }
  }
  const scored = [...byUrl.values()]
    .filter((c) => !ownUsername || String(c.author).toLowerCase() !== ownUsername)
    .map((c) => ({ ...c, ...scoreAffiliateCandidate(c.text, queries) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  const candidates = [];
  for (const candidate of scored) {
    const entry = {
      postUrl: candidate.postUrl,
      author: candidate.author,
      excerpt: candidate.text.slice(0, 280),
      score: candidate.score,
      reasons: candidate.reasons,
    };
    try {
      const draftRes = await apiRequest("POST", "/api/affiliate/draft", {
        affiliateItemId: Number(item.id),
        playbook,
        channel,
        contextText: candidate.text.slice(0, 1000),
      });
      entry.draft = draftRes?.draft || "";
      if (flags.queue && entry.draft) {
        // Save as draft WITHOUT feed-publish target so user never accidentally publishes a reply as a standalone feed post.
        const created = await apiRequest("POST", "/api/content-bank", {
          space: "affiliate",
          title: `${item.name} · ${AFFILIATE_PLAYBOOK_LABELS[playbook]} · @${candidate.author}`,
          text: `${entry.draft}\n\n[Target: ${candidate.postUrl}]`,
          imagePath: item.image_path || item.imagePath || null,
          affiliateItemId: Number(item.id),
          pillar: playbook,
          targets: [],
        });
        entry.queuedItemId = created?.id ?? null;
        entry.queueNote =
          "Tersimpan sebagai draft (tanpa target auto-publish feed karena ini balasan/quote ke target spesifik).";
      }
    } catch (error) {
      entry.error = error?.message || String(error);
    }
    candidates.push(entry);
  }
  return {
    item: { id: item.id, name: item.name, url: item.url, program: item.program },
    channel,
    playbook,
    queries,
    accountId: String(account.id),
    considered: byUrl.size,
    errors,
    candidates,
  };
}

async function handleAffiliate(sub, rest, flags) {
  if (!sub || sub === "list") return apiRequest("GET", "/api/affiliate/items");
  if (sub === "queue") return apiRequest("GET", "/api/content-bank?space=affiliate");
  if (sub === "create") {
    const raw = parseJsonInput(flags);
    const payload = raw || {
      name: requireFlag(flags, "name"),
      url: requireFlag(flags, "url"),
      program: String(flags.program || "shopee"),
      commission: String(flags.commission || ""),
      score: flags.score !== undefined ? Number(flags.score) : 50,
      disclosure: String(flags.disclosure || "#ad"),
      notes: String(flags.notes || ""),
      imagePath: flags.image ? String(flags.image) : null,
    };
    return apiRequest("POST", "/api/affiliate/items", payload);
  }
  if (sub === "update") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID link affiliate: affiliate update <id> --json='...'");
    const body = parseJsonInput(flags);
    if (!body) throw new Error("Wajib isi --json atau --json-file");
    return apiRequest("PUT", `/api/affiliate/items/${encodeURIComponent(id)}`, body);
  }
  if (sub === "delete") {
    const id = rest[0];
    if (!id) throw new Error("Isi ID link affiliate: affiliate delete <id>");
    return apiRequest("DELETE", `/api/affiliate/items/${encodeURIComponent(id)}`);
  }
  if (sub === "research") return handleAffiliateResearch(rest, flags);
  if (sub === "today") return handleAffiliateToday(flags);
  if (sub === "hunt") return handleAffiliateHunt(rest, flags);
  if (sub === "draft") {
    const itemId = rest[0];
    if (!itemId) throw new Error("Isi itemId: affiliate draft <itemId>");
    return apiRequest("POST", "/api/affiliate/draft", {
      affiliateItemId: Number(itemId),
      playbook: String(flags.playbook || "post"),
      channel: String(flags.channel || "threads"),
      contextText: String(flags.context || ""),
    });
  }
  throw new Error(`Sub-command affiliate tidak dikenal: ${sub}`);
}

async function handleInbox(channel, flags) {
  const qs = flags.account ? `?accountId=${encodeURIComponent(String(flags.account))}` : "";
  if (channel === "facebook") return apiRequest("GET", `/api/chat/threads${qs}`);
  if (channel === "threads") return apiRequest("GET", `/api/threads/dm/threads${qs}`);
  if (channel === "instagram") return apiRequest("GET", `/api/instagram/threads${qs}`);
  if (channel === "x") return apiRequest("GET", `/api/x/dm/threads${qs}`);
  throw new Error("Channel inbox wajib: facebook | threads | instagram | x");
}

async function handleMessages(channel, threadKey) {
  if (!threadKey) throw new Error("Isi threadKey: messages <channel> <threadKey>");
  if (channel === "facebook") {
    const encoded = Buffer.from(threadKey, "utf8").toString("base64url");
    return apiRequest("GET", `/api/chat/threads/${encoded}/messages`);
  }
  const encoded = encodeURIComponent(threadKey);
  if (channel === "threads")
    return apiRequest("GET", `/api/threads/dm/threads/${encoded}/messages`);
  if (channel === "instagram")
    return apiRequest("GET", `/api/instagram/threads/${encoded}/messages`);
  if (channel === "x") return apiRequest("GET", `/api/x/dm/threads/${encoded}/messages`);
  throw new Error("Channel messages wajib: facebook | threads | instagram | x");
}

async function handleSyncInbox(channel, flags) {
  await ensureQueueIdle();
  const body = flags.account ? { accountId: String(flags.account) } : {};
  if (channel === "facebook") return apiRequest("POST", "/api/chat/sync", body);
  if (channel === "threads") return apiRequest("POST", "/api/threads/dm/sync", body);
  if (channel === "instagram") return apiRequest("POST", "/api/instagram/threads/sync", body);
  if (channel === "x") return apiRequest("POST", "/api/x/dm/sync", body);
  throw new Error("Channel sync-inbox wajib: facebook | threads | instagram | x");
}

async function handleSendDm(channel, flags) {
  await ensureQueueIdle();
  const accountId = requireFlag(flags, "account");
  const text = requireFlag(flags, "text");
  if (channel === "facebook") {
    const key = requireFlag(flags, "thread", "thread key dari inbox facebook");
    return apiRequest("POST", "/api/chat/send", { accountId, key, text });
  }
  if (channel === "threads") {
    const payload = { accountId, text };
    if (flags.thread) payload.threadUrl = String(flags.thread);
    if (flags.user) payload.username = String(flags.user);
    if (!payload.threadUrl && !payload.username) {
      throw new Error("Threads DM wajib --thread=<url> atau --user=<username>");
    }
    return apiRequest("POST", "/api/threads/dm/send", payload);
  }
  if (channel === "instagram") {
    const threadUrl = requireFlag(flags, "thread", "URL thread DM Instagram");
    return apiRequest("POST", "/api/instagram/send", { accountId, threadUrl, text });
  }
  if (channel === "x") {
    const threadUrl = requireFlag(flags, "thread", "URL thread DM X");
    return apiRequest("POST", "/api/x/dm/send", { accountId, threadUrl, text });
  }
  throw new Error("Channel send-dm wajib: facebook | threads | instagram | x");
}

async function handleThreads(sub, rest, flags) {
  if (sub === "preview") {
    const id = rest[0] || flags.listing;
    if (!id) throw new Error("Isi listingId: threads preview <listingId>");
    return apiRequest("GET", `/api/threads/preview?listingId=${encodeURIComponent(String(id))}`);
  }
  if (sub === "post") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const listingId = Number(requireFlag(flags, "listing"));
    return apiRequest("POST", "/api/threads/run", {
      accountId,
      listingIds: [listingId],
      limit: 1,
      topic: String(flags.topic || ""),
    });
  }
  if (sub === "search") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const query = requireFlag(flags, "query");
    return apiRequest("POST", "/api/threads/searches", {
      accountId,
      source: "search",
      targetType: "home",
      query,
    });
  }
  if (sub === "searches") {
    const accountId = requireFlag(flags, "account");
    const source = String(flags.source || "search");
    return apiRequest(
      "GET",
      `/api/threads/searches/latest?accountId=${encodeURIComponent(accountId)}&source=${encodeURIComponent(source)}`,
    );
  }
  throw new Error(`Sub-command threads tidak dikenal: ${sub}`);
}

async function handleX(sub, rest, flags) {
  if (sub === "preview") {
    const id = rest[0] || flags.listing;
    if (!id) throw new Error("Isi listingId: x preview <listingId>");
    return apiRequest("GET", `/api/x/preview?listingId=${encodeURIComponent(String(id))}`);
  }
  if (sub === "post") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const listingId = Number(requireFlag(flags, "listing"));
    return apiRequest("POST", "/api/x/run", { accountId, listingIds: [listingId], limit: 1 });
  }
  if (sub === "search") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const query = requireFlag(flags, "query");
    const limit = flags.limit ? Number(flags.limit) : 15;
    return apiRequest("POST", "/api/x/search", { accountId, query, limit });
  }
  if (sub === "searches") {
    const qs = flags.account ? `?accountId=${encodeURIComponent(String(flags.account))}` : "";
    return apiRequest("GET", `/api/x/searches${qs}`);
  }
  if (sub === "results") {
    const searchId = rest[0];
    if (!searchId) throw new Error("Isi searchId: x results <searchId>");
    return apiRequest("GET", `/api/x/searches/${encodeURIComponent(searchId)}/results`);
  }
  if (sub === "reply") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const postUrl = requireFlag(flags, "url");
    const text = requireFlag(flags, "text");
    return apiRequest("POST", "/api/x/replies", { accountId, postUrl, text });
  }
  throw new Error(`Sub-command x tidak dikenal: ${sub}`);
}

async function handleIg(sub, rest, flags) {
  if (sub === "preview") {
    const id = rest[0] || flags.listing;
    if (!id) throw new Error("Isi listingId: ig preview <listingId>");
    return apiRequest("GET", `/api/instagram/preview?listingId=${encodeURIComponent(String(id))}`);
  }
  if (sub === "post") {
    await ensureQueueIdle();
    const accountId = requireFlag(flags, "account");
    const listingId = Number(requireFlag(flags, "listing"));
    return apiRequest("POST", "/api/instagram/run", {
      accountId,
      listingIds: [listingId],
      limit: 1,
    });
  }
  throw new Error(`Sub-command ig tidak dikenal: ${sub}`);
}

async function handleFb(sub, rest, flags) {
  if (sub === "stop") {
    return apiRequest("POST", "/api/stop-automation", { mode: "all" });
  }
  if (sub === "run") {
    await ensureQueueIdle();
    const mode = rest[0];
    if (!["marketplace", "viral", "sundul", "comment", "chat"].includes(mode)) {
      throw new Error("Mode fb run wajib: marketplace | viral | sundul | comment | chat");
    }
    if (mode === "sundul") {
      return apiRequest("POST", "/api/run-sundul", {
        autoMode: true,
        accountId: flags.account ? String(flags.account) : undefined,
      });
    }
    return apiRequest("POST", "/api/run-automation", {
      mode,
      accountId: flags.account ? String(flags.account) : undefined,
      targetUrl: flags.url ? String(flags.url) : undefined,
    });
  }
  throw new Error(`Sub-command fb tidak dikenal: ${sub}`);
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const [cmd, sub, ...rest] = positional;

  if (!cmd || cmd === "help" || flags.help) {
    printHelp();
    return;
  }

  let result;
  if (cmd === "status") result = await handleStatus();
  else if (cmd === "manifest") result = await apiRequest("GET", "/api/agent-manifest");
  else if (cmd === "stores") result = await apiRequest("GET", "/api/groups");
  else if (cmd === "accounts") result = await handleAccounts(sub);
  else if (cmd === "upload") {
    if (!sub) throw new Error("Isi path gambar: upload <filePath>");
    result = await uploadImage(sub);
  } else if (cmd === "products") result = await handleProducts(sub, rest, flags);
  else if (cmd === "posts") result = await handlePosts(sub, rest, flags);
  else if (cmd === "presets") result = await handlePresets(sub, flags);
  else if (cmd === "affiliate") result = await handleAffiliate(sub, rest, flags);
  else if (cmd === "inbox") result = await handleInbox(sub, flags);
  else if (cmd === "messages") result = await handleMessages(sub, rest[0]);
  else if (cmd === "sync-inbox") result = await handleSyncInbox(sub, flags);
  else if (cmd === "send-dm") result = await handleSendDm(sub, flags);
  else if (cmd === "threads") result = await handleThreads(sub, rest, flags);
  else if (cmd === "x") result = await handleX(sub, rest, flags);
  else if (cmd === "ig") result = await handleIg(sub, rest, flags);
  else if (cmd === "fb") result = await handleFb(sub, rest, flags);
  else
    throw new Error(`Perintah tidak dikenal: ${cmd}. Jalankan "node scripts/agent-cli.js help".`);

  printJson(result);
}

if (require.main === module) {
  main().catch((error) => {
    const output = {
      ok: false,
      error: error?.message || String(error),
      ...(error?.status ? { status: error.status } : {}),
      ...(error?.payload ? { detail: error.payload } : {}),
    };
    process.stderr.write(`${JSON.stringify(output, null, 2)}\n`);
    process.exit(error?.exitCode || 1);
  });
}

module.exports = {
  extractXSearchResults,
  getWitaDateKey,
  isSafeExternalHttpsUrl,
  parseArgs,
  parseSqlTimestampMs,
  researchAffiliateUrl,
  scoreAffiliateCandidate,
  scoreAffiliateForToday,
};
