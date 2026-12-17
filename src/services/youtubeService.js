// @ts-check
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Readable } = require("node:stream");
const { maskCredential } = require("../utils/affiliateHelpers");
const { detectImageType } = require("../utils/imageTypes");
const { detectVideoType } = require("../utils/videoTypes");
const YouTubeStore = require("../web/services/youtubeStore");

const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const YOUTUBE_API_BASE = "https://www.googleapis.com/youtube/v3";
const YOUTUBE_UPLOAD_BASE = "https://www.googleapis.com/upload/youtube/v3";

const OAUTH_SCOPES = [
  "https://www.googleapis.com/auth/youtube.upload",
  "https://www.googleapis.com/auth/youtube.readonly",
];

const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 20000;
const UPLOAD_TIMEOUT_MS = 5 * 60 * 1000;
const MAX_VIDEO_BYTES = 256 * 1024 * 1024;
const ALLOWED_PRIVACY = new Set(["public", "unlisted", "private"]);

/** @type {Map<string, { accountId: string, expiresAt: number }>} */
const pendingOAuthStates = new Map();

/**
 * @param {string} message
 * @param {string} code
 * @param {number} [statusCode]
 */
function createYouTubeError(message, code, statusCode = 400) {
  /** @type {Error & { code?: string, statusCode?: number }} */
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
function readConfig(env = process.env) {
  const clientId = String(env.YOUTUBE_CLIENT_ID || "").trim();
  const clientSecret = String(env.YOUTUBE_CLIENT_SECRET || "").trim();
  const port = String(env.PORT || "3000").trim() || "3000";
  const defaultRedirect = `http://127.0.0.1:${port}/api/youtube/oauth/callback`;
  const redirectUri = String(env.YOUTUBE_REDIRECT_URI || "").trim() || defaultRedirect;

  let redirectError = "";
  try {
    const parsed = new URL(redirectUri);
    const isLoopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
    if (!isLoopback || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
      redirectError = "YOUTUBE_REDIRECT_URI wajib localhost/127.0.0.1.";
    }
  } catch {
    redirectError = "YOUTUBE_REDIRECT_URI tidak valid.";
  }

  const missingEnv = [];
  if (!clientId) missingEnv.push("YOUTUBE_CLIENT_ID");
  if (!clientSecret) missingEnv.push("YOUTUBE_CLIENT_SECRET");

  return {
    clientId,
    clientSecret,
    redirectUri,
    redirectError,
    missingEnv,
    configured: missingEnv.length === 0 && !redirectError,
  };
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 */
function getStatus(env = process.env) {
  const cfg = readConfig(env);
  return {
    provider: "youtube",
    label: "YouTube Data API v3",
    freeTier: true,
    configured: cfg.configured,
    clientIdMasked: maskCredential(cfg.clientId),
    redirectUri: cfg.redirectUri,
    missingEnv: cfg.missingEnv,
    ...(cfg.redirectError ? { error: cfg.redirectError } : {}),
    docsUrl: "https://console.cloud.google.com/apis/library/youtube.googleapis.com",
    setupHint:
      "Aktifkan YouTube Data API v3 gratis di Google Cloud Console -> buat OAuth Client ID (Web Application) dengan redirect URI di bawah -> isi YOUTUBE_CLIENT_ID dan YOUTUBE_CLIENT_SECRET di Pengaturan -> Integrasi & API.",
  };
}

function pruneExpiredStates(nowMs = Date.now()) {
  for (const [key, entry] of pendingOAuthStates.entries()) {
    if (entry.expiresAt <= nowMs) {
      pendingOAuthStates.delete(key);
    }
  }
}

/**
 * @param {string} accountId
 * @param {number} [nowMs]
 */
function createOAuthState(accountId, nowMs = Date.now()) {
  pruneExpiredStates(nowMs);
  const state = crypto.randomBytes(24).toString("hex");
  pendingOAuthStates.set(state, {
    accountId: String(accountId),
    expiresAt: nowMs + OAUTH_STATE_TTL_MS,
  });
  return state;
}

/**
 * @param {string} state
 * @param {number} [nowMs]
 */
function consumeOAuthState(state, nowMs = Date.now()) {
  pruneExpiredStates(nowMs);
  const clean = String(state || "").trim();
  if (!clean) return null;
  const entry = pendingOAuthStates.get(clean);
  if (!entry) return null;
  pendingOAuthStates.delete(clean);
  if (entry.expiresAt <= nowMs) return null;
  return entry.accountId;
}

/**
 * @param {{ accountId: string, env?: NodeJS.ProcessEnv, nowMs?: () => number }} options
 */
function buildAuthUrl({ accountId, env = process.env, nowMs = Date.now }) {
  const cfg = readConfig(env);
  if (cfg.redirectError) {
    throw createYouTubeError(cfg.redirectError, "INVALID_YOUTUBE_REDIRECT", 500);
  }
  if (!cfg.configured) {
    throw createYouTubeError(
      `YouTube Data API v3 belum dikonfigurasi. Lengkapi ${cfg.missingEnv.join(" dan ")} di Pengaturan -> Integrasi & API.`,
      "YOUTUBE_NOT_CONFIGURED",
      503,
    );
  }
  const state = createOAuthState(accountId, nowMs());
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", OAUTH_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("state", state);
  return { authUrl: url.toString(), state, redirectUri: cfg.redirectUri };
}

/**
 * @param {string} url
 * @param {RequestInit} init
 * @param {number} timeoutMs
 * @param {typeof fetch} [fetchImpl]
 */
async function fetchWithTimeout(url, init, timeoutMs, fetchImpl) {
  const fetchFn = fetchImpl || globalThis.fetch;
  if (typeof fetchFn !== "function") {
    throw createYouTubeError("Fetch runtime tidak tersedia.", "FETCH_UNAVAILABLE", 500);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err?.name === "AbortError") {
      throw createYouTubeError("Request ke Google/YouTube API timeout.", "YOUTUBE_TIMEOUT", 504);
    }
    throw createYouTubeError(
      `Gagal menghubungi Google/YouTube API: ${err?.message || "network error"}`,
      "YOUTUBE_NETWORK_ERROR",
      502,
    );
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {{ code: string, env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, nowMs?: () => number }} options
 */
async function exchangeCodeForTokens({ code, env = process.env, fetchImpl, nowMs = Date.now }) {
  const cfg = readConfig(env);
  if (!cfg.configured) {
    throw createYouTubeError(
      "YouTube OAuth belum dikonfigurasi di .env.",
      "YOUTUBE_NOT_CONFIGURED",
      503,
    );
  }
  const cleanCode = String(code || "").trim();
  if (!cleanCode) {
    throw createYouTubeError("Kode OAuth Google kosong.", "YOUTUBE_OAUTH_CODE_MISSING", 400);
  }
  const body = new URLSearchParams({
    code: cleanCode,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    redirect_uri: cfg.redirectUri,
    grant_type: "authorization_code",
  });

  const response = await fetchWithTimeout(
    GOOGLE_TOKEN_ENDPOINT,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    },
    REQUEST_TIMEOUT_MS,
    fetchImpl,
  );
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw createYouTubeError("Respon token Google tidak valid.", "YOUTUBE_TOKEN_INVALID", 502);
  }
  if (!response.ok || !parsed?.access_token) {
    const msg = parsed?.error_description || parsed?.error || `HTTP ${response.status}`;
    throw createYouTubeError(`Gagal tukar token Google: ${msg}`, "YOUTUBE_OAUTH_FAILED", 502);
  }

  const expiresInSec = Number(parsed.expires_in || 3600);
  return {
    accessToken: String(parsed.access_token),
    refreshToken: parsed.refresh_token ? String(parsed.refresh_token) : null,
    tokenExpiresAt: nowMs() + Math.max(60, expiresInSec - 60) * 1000,
  };
}

/**
 * @param {{ refreshToken: string, env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, nowMs?: () => number }} options
 */
async function refreshAccessToken({
  refreshToken,
  env = process.env,
  fetchImpl,
  nowMs = Date.now,
}) {
  const cfg = readConfig(env);
  if (!cfg.configured) {
    throw createYouTubeError(
      "YouTube Data API v3 belum dikonfigurasi di Pengaturan -> Integrasi & API.",
      "YOUTUBE_NOT_CONFIGURED",
      503,
    );
  }
  const cleanRefresh = String(refreshToken || "").trim();
  if (!cleanRefresh) {
    throw createYouTubeError(
      "Refresh token YouTube tidak tersedia. Hubungkan ulang akun YouTube.",
      "YOUTUBE_REFRESH_TOKEN_MISSING",
      401,
    );
  }
  const body = new URLSearchParams({
    refresh_token: cleanRefresh,
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    grant_type: "refresh_token",
  });
  const response = await fetchWithTimeout(
    GOOGLE_TOKEN_ENDPOINT,
    {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: body.toString(),
    },
    REQUEST_TIMEOUT_MS,
    fetchImpl,
  );
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw createYouTubeError(
      "Respon refresh token Google tidak valid.",
      "YOUTUBE_TOKEN_INVALID",
      502,
    );
  }
  if (!response.ok || !parsed?.access_token) {
    const msg = parsed?.error_description || parsed?.error || `HTTP ${response.status}`;
    throw createYouTubeError(
      `Sesi YouTube kedaluwarsa (${msg}). Hubungkan ulang akun YouTube di tab Akun.`,
      "YOUTUBE_TOKEN_REFRESH_FAILED",
      401,
    );
  }
  const expiresInSec = Number(parsed.expires_in || 3600);
  return {
    accessToken: String(parsed.access_token),
    tokenExpiresAt: nowMs() + Math.max(60, expiresInSec - 60) * 1000,
  };
}

/**
 * @param {{ accessToken: string, fetchImpl?: typeof fetch }} options
 */
async function fetchOwnChannel({ accessToken, fetchImpl }) {
  const url = `${YOUTUBE_API_BASE}/channels?part=snippet&mine=true`;
  const response = await fetchWithTimeout(
    url,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    REQUEST_TIMEOUT_MS,
    fetchImpl,
  );
  const text = await response.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    throw createYouTubeError("Respon channel YouTube tidak valid.", "YOUTUBE_CHANNEL_INVALID", 502);
  }
  if (!response.ok) {
    const msg = parsed?.error?.message || `HTTP ${response.status}`;
    throw createYouTubeError(`Gagal membaca channel YouTube: ${msg}`, "YOUTUBE_CHANNEL_ERROR", 502);
  }
  const item = Array.isArray(parsed?.items) ? parsed.items[0] : null;
  if (!item?.id) {
    throw createYouTubeError(
      "Akun Google ini belum memiliki channel YouTube. Buat channel dulu di youtube.com.",
      "YOUTUBE_CHANNEL_NOT_FOUND",
      400,
    );
  }
  const snippet = item.snippet || {};
  const avatarUrl =
    snippet.thumbnails?.medium?.url ||
    snippet.thumbnails?.default?.url ||
    snippet.thumbnails?.high?.url ||
    null;

  return {
    channelId: String(item.id),
    channelTitle: String(snippet.title || "YouTube Channel").trim(),
    handle: snippet.customUrl ? String(snippet.customUrl).trim() : null,
    avatarUrl: avatarUrl ? String(avatarUrl).trim() : null,
  };
}

/**
 * Ensures an account has a fresh OAuth2 access token.
 * @param {string} accountId
 * @param {{ env?: NodeJS.ProcessEnv, fetchImpl?: typeof fetch, store?: typeof YouTubeStore, nowMs?: () => number }} [deps]
 */
async function ensureFreshAccessToken(accountId, deps = {}) {
  const store = deps.store || YouTubeStore;
  const nowMs = deps.nowMs || Date.now;
  const creds = store.getYouTubeAccountCredentials(accountId);
  if (!creds) {
    throw createYouTubeError(
      `Akun YouTube (${accountId}) tidak ditemukan.`,
      "YOUTUBE_ACCOUNT_NOT_FOUND",
      404,
    );
  }
  if (!creds.linked || !creds.refresh_token) {
    throw createYouTubeError(
      `Akun YouTube (${creds.name}) belum terhubung Google OAuth.`,
      "YOUTUBE_ACCOUNT_NOT_LINKED",
      400,
    );
  }
  if (creds.access_token && creds.token_expires_at > nowMs() + 60 * 1000) {
    return creds.access_token;
  }
  const refreshed = await refreshAccessToken({
    refreshToken: creds.refresh_token,
    env: deps.env || process.env,
    fetchImpl: deps.fetchImpl,
    nowMs,
  });
  store.updateYouTubeAccessToken(accountId, refreshed);
  return refreshed.accessToken;
}

/**
 * Normalizes optional publishAt timestamp into ISO-8601 UTC string for YouTube Data API v3.
 * @param {string | null | undefined} rawPublishAt
 */
function normalizePublishAtIso(rawPublishAt) {
  if (!rawPublishAt) return null;
  const raw = String(rawPublishAt).trim();
  if (!raw) return null;
  const isoCandidate = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(raw)
    ? `${raw.replace(" ", "T")}Z`
    : raw;
  const parsed = Date.parse(isoCandidate);
  if (!Number.isFinite(parsed)) {
    throw createYouTubeError(
      "Format waktu jadwal publishAt tidak valid.",
      "INVALID_PUBLISH_AT",
      400,
    );
  }
  if (parsed <= Date.now() + 60 * 1000) {
    return null;
  }
  return new Date(parsed).toISOString();
}

/**
 * Builds YouTube Data API v3 video metadata body for Video or Shorts.
 * @param {{
 *   title: string,
 *   description?: string,
 *   tags?: string[] | string,
 *   categoryId?: string,
 *   privacyStatus?: string,
 *   publishAt?: string | null,
 *   madeForKids?: boolean,
 *   format?: string
 * }} input
 */
function buildVideoMetadata(input) {
  const format =
    String(input.format || "video")
      .trim()
      .toLowerCase() === "shorts"
      ? "shorts"
      : "video";
  const title = String(input.title || "")
    .trim()
    .slice(0, 100);
  if (!title) {
    throw createYouTubeError(
      "Judul video YouTube wajib diisi (1-100 karakter).",
      "INVALID_YOUTUBE_TITLE",
      400,
    );
  }
  let description = String(input.description || "")
    .trim()
    .slice(0, 4950);
  if (format === "shorts" && !/#shorts\b/i.test(title) && !/#shorts\b/i.test(description)) {
    description = description ? `${description}\n\n#Shorts` : "#Shorts";
  }

  const rawTags = Array.isArray(input.tags)
    ? input.tags
    : typeof input.tags === "string"
      ? input.tags.split(",")
      : [];
  const tags = rawTags
    .map((t) =>
      String(t || "")
        .trim()
        .replace(/^#/, "")
        .slice(0, 40),
    )
    .filter(Boolean)
    .slice(0, 20);

  const requestedPrivacy = String(input.privacyStatus || "private")
    .trim()
    .toLowerCase();
  if (!ALLOWED_PRIVACY.has(requestedPrivacy)) {
    throw createYouTubeError(
      "privacyStatus wajib salah satu dari: private, unlisted, public.",
      "INVALID_PRIVACY_STATUS",
      400,
    );
  }

  const publishAt = normalizePublishAtIso(input.publishAt);
  // YouTube Data API v3 mandates privacyStatus="private" whenever publishAt is specified
  const effectivePrivacy = publishAt ? "private" : requestedPrivacy;

  const snippet = {
    title,
    description: description.slice(0, 5000),
    categoryId: String(input.categoryId || "22").trim() || "22",
    ...(tags.length > 0 ? { tags } : {}),
  };

  const status = {
    privacyStatus: effectivePrivacy,
    selfDeclaredMadeForKids: Boolean(input.madeForKids),
    ...(publishAt ? { publishAt } : {}),
  };

  return { format, snippet, status, effectivePrivacy, publishAt };
}

/**
 * Validates video file on disk (magic bytes + size cap) and returns mime & size.
 * @param {string} videoFilePath
 */
function inspectLocalVideoFile(videoFilePath) {
  if (!videoFilePath || !fs.existsSync(videoFilePath)) {
    throw createYouTubeError("File video tidak ditemukan.", "YOUTUBE_VIDEO_MISSING", 400);
  }
  const stat = fs.statSync(videoFilePath);
  if (!stat.isFile() || stat.size <= 0) {
    throw createYouTubeError("File video kosong atau tidak valid.", "YOUTUBE_VIDEO_INVALID", 400);
  }
  if (stat.size > MAX_VIDEO_BYTES) {
    throw createYouTubeError(
      `Ukuran video melebihi batas maksimal ${Math.round(MAX_VIDEO_BYTES / (1024 * 1024))}MB.`,
      "YOUTUBE_VIDEO_TOO_LARGE",
      400,
    );
  }
  const header = Buffer.alloc(32);
  const fd = fs.openSync(videoFilePath, "r");
  let bytesRead = 0;
  try {
    bytesRead = fs.readSync(fd, header, 0, header.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const detected = detectVideoType(header.subarray(0, bytesRead));
  if (!detected) {
    throw createYouTubeError(
      `Format video ${path.extname(videoFilePath)} tidak valid (wajib MP4, MOV, atau WebM).`,
      "YOUTUBE_VIDEO_FORMAT_INVALID",
      400,
    );
  }
  return { size: stat.size, mime: detected.mime };
}

/**
 * Resumable upload of a local video (Shorts or regular Video) to YouTube Data API v3.
 * @param {{
 *   accessToken: string,
 *   videoFilePath: string,
 *   title: string,
 *   description?: string,
 *   tags?: string[] | string,
 *   categoryId?: string,
 *   privacyStatus?: string,
 *   publishAt?: string | null,
 *   madeForKids?: boolean,
 *   format?: string,
 *   thumbnailFilePath?: string | null
 * }} options
 * @param {{ fetchImpl?: typeof fetch }} [deps]
 */
async function uploadVideo(options, deps = {}) {
  const { size, mime } = inspectLocalVideoFile(options.videoFilePath);
  const meta = buildVideoMetadata(options);
  const metadataJson = JSON.stringify({ snippet: meta.snippet, status: meta.status });

  const initUrl = `${YOUTUBE_UPLOAD_BASE}/videos?uploadType=resumable&part=snippet,status`;
  const initResp = await fetchWithTimeout(
    initUrl,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${options.accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Length": String(size),
        "X-Upload-Content-Type": mime,
      },
      body: metadataJson,
    },
    REQUEST_TIMEOUT_MS,
    deps.fetchImpl,
  );

  if (!initResp.ok) {
    const errText = await initResp.text();
    let apiMsg = `HTTP ${initResp.status}`;
    try {
      const parsed = JSON.parse(errText);
      apiMsg = parsed?.error?.message || apiMsg;
    } catch {
      // keep HTTP status
    }
    throw createYouTubeError(
      `YouTube menolak inisiasi upload: ${apiMsg}`,
      "YOUTUBE_UPLOAD_INIT_FAILED",
      502,
    );
  }

  const uploadLocation = initResp.headers?.get?.("location") || "";
  if (!uploadLocation || !uploadLocation.startsWith("https://")) {
    throw createYouTubeError(
      "YouTube tidak mengembalikan URL upload resumable.",
      "YOUTUBE_UPLOAD_LOCATION_MISSING",
      502,
    );
  }

  // Stream video bytes directly from disk to keep Node heap usage minimal (<5MB even for 256MB files)
  const fileStream = fs.createReadStream(options.videoFilePath);
  const webBody = Readable.toWeb(fileStream);
  let uploadResp;
  try {
    uploadResp = await fetchWithTimeout(
      uploadLocation,
      /** @type {RequestInit} */ ({
        method: "PUT",
        headers: {
          Authorization: `Bearer ${options.accessToken}`,
          "Content-Type": mime,
          "Content-Length": String(size),
        },
        body: /** @type {any} */ (webBody),
        duplex: "half",
      }),
      UPLOAD_TIMEOUT_MS,
      deps.fetchImpl,
    );
  } finally {
    if (!fileStream.destroyed) {
      fileStream.destroy();
    }
  }

  const uploadText = await uploadResp.text();
  let uploaded = null;
  try {
    uploaded = uploadText ? JSON.parse(uploadText) : null;
  } catch {
    throw createYouTubeError(
      "Respon upload YouTube bukan JSON valid.",
      "YOUTUBE_UPLOAD_INVALID",
      502,
    );
  }

  if (!uploadResp.ok || !uploaded?.id) {
    const apiMsg = uploaded?.error?.message || `HTTP ${uploadResp.status}`;
    throw createYouTubeError(`Upload video YouTube gagal: ${apiMsg}`, "YOUTUBE_UPLOAD_FAILED", 502);
  }

  const videoId = String(uploaded.id);
  const videoUrl =
    meta.format === "shorts"
      ? `https://youtube.com/shorts/${videoId}`
      : `https://www.youtube.com/watch?v=${videoId}`;

  let thumbnailWarning = "";
  if (options.thumbnailFilePath && fs.existsSync(options.thumbnailFilePath)) {
    try {
      const thumbBuf = await fs.promises.readFile(options.thumbnailFilePath);
      const detectedThumb = detectImageType(thumbBuf);
      if (detectedThumb) {
        const thumbResp = await fetchWithTimeout(
          `${YOUTUBE_UPLOAD_BASE}/thumbnails/set?videoId=${encodeURIComponent(videoId)}`,
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${options.accessToken}`,
              "Content-Type": detectedThumb.mime,
              "Content-Length": String(thumbBuf.length),
            },
            body: thumbBuf,
          },
          REQUEST_TIMEOUT_MS,
          deps.fetchImpl,
        );
        if (!thumbResp.ok) {
          thumbnailWarning =
            "Video berhasil terupload, tapi custom thumbnail ditolak YouTube (pastikan channel sudah verifikasi nomor HP).";
        }
      }
    } catch {
      thumbnailWarning = "Video berhasil terupload, tapi upload thumbnail gagal.";
    }
  }

  return {
    videoId,
    videoUrl,
    watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
    shortsUrl: `https://youtube.com/shorts/${videoId}`,
    format: meta.format,
    privacyStatus: uploaded?.status?.privacyStatus || meta.effectivePrivacy,
    publishAt: meta.publishAt,
    ...(thumbnailWarning ? { thumbnailWarning } : {}),
  };
}

module.exports = {
  GOOGLE_AUTH_ENDPOINT,
  GOOGLE_TOKEN_ENDPOINT,
  MAX_VIDEO_BYTES,
  OAUTH_SCOPES,
  buildAuthUrl,
  buildVideoMetadata,
  consumeOAuthState,
  createOAuthState,
  ensureFreshAccessToken,
  exchangeCodeForTokens,
  fetchOwnChannel,
  getStatus,
  inspectLocalVideoFile,
  normalizePublishAtIso,
  readConfig,
  refreshAccessToken,
  uploadVideo,
};
