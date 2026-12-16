const fs = require("node:fs");
const path = require("node:path");

const DEFAULT_BASE_URL = "http://127.0.0.1:3000";
const WITA_OFFSET_MS = 8 * 60 * 60 * 1000;
const BOOLEAN_FLAGS = new Set(["help", "create", "force", "queue", "dry-run", "headless"]);

const CHANNEL_ACCOUNT_ENDPOINTS = Object.freeze({
  facebook: "/api/accounts",
  threads: "/api/threads/accounts",
  instagram: "/api/instagram/accounts",
  x: "/api/x/accounts",
});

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

async function resolveChannelAccount(channel, explicitAccountId = "") {
  const endpoint = CHANNEL_ACCOUNT_ENDPOINTS[channel];
  if (!endpoint) {
    throw new Error(`Channel akun tidak didukung: ${channel || "-"}.`);
  }
  const cleanAccountId = typeof explicitAccountId === "string" ? explicitAccountId.trim() : "";
  if (!cleanAccountId) {
    throw new Error(
      `Akun ${channel} wajib dipilih secara eksplisit dengan --account=<id>. Jalankan "accounts ${channel}" untuk melihat daftar ID akun.`,
    );
  }
  const rows = await apiRequest("GET", endpoint);
  const list = Array.isArray(rows) ? rows : [];
  const isActiveAndLinked = (row) =>
    Boolean(
      row &&
      (row.linked === true || row.linked === 1) &&
      row.is_active !== false &&
      row.is_active !== 0 &&
      row.isActive !== false &&
      row.isActive !== 0,
    );
  const found = list.find((row) => String(row.id) === cleanAccountId);
  if (!found) {
    throw new Error(`Akun ${channel} dengan ID "${cleanAccountId}" tidak ditemukan.`);
  }
  if (!isActiveAndLinked(found)) {
    throw new Error(`Akun ${channel} "${cleanAccountId}" tidak aktif atau belum login.`);
  }
  return found;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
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

function printJson(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

module.exports = {
  BOOLEAN_FLAGS,
  CHANNEL_ACCOUNT_ENDPOINTS,
  DEFAULT_BASE_URL,
  apiRequest,
  detectMimeType,
  ensureQueueIdle,
  getWitaDateKey,
  parseArgs,
  parseJsonFlag,
  parseJsonInput,
  parseSqlTimestampMs,
  printJson,
  requireFlag,
  resolveBaseUrl,
  resolveChannelAccount,
  sleep,
  uploadImage,
};
