#!/usr/bin/env node
/**
 * Automation Post — Terminal AI Agent CLI Toolkit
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
  const raw = String(process.env.AUTOMATION_POST_URL || DEFAULT_BASE_URL).trim();
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error(`AUTOMATION_POST_URL tidak valid: ${raw}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) {
    throw new Error(`Refusing non-localhost base URL: ${raw}`);
  }
  return parsed.origin;
}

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
      `Server Automation Post tidak aktif di ${baseUrl}. Jalankan dulu: node src/web/server.js (${error.message})`,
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
    "Automation Post CLI — Toolkit untuk Terminal AI Agent",
    "",
    "Cara pakai: node scripts/agent-cli.js <perintah> [sub] [--opsi=nilai]",
    "Base URL  : http://127.0.0.1:3000 (override via AUTOMATION_POST_URL)",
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
