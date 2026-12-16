const crypto = require("node:crypto");
const { db } = require("./database");

const ALLOWED_SPACES = new Set(["growth", "affiliate"]);
const ALLOWED_CHANNELS = new Set(["facebook", "threads", "instagram", "x", "youtube"]);
const ALLOWED_PROGRAMS = new Set(["shopee", "tiktok", "tokopedia", "lazada", "other"]);
const ALLOWED_AFFILIATE_STATUSES = new Set(["active", "paused", "archived"]);
const ALLOWED_ITEM_STATUSES = new Set(["draft", "scheduled", "published", "archived"]);
const ALLOWED_FINISH_STATUSES = new Set(["published", "unverified", "failed", "missed", "skipped"]);
const PROTECTED_TARGET_STATUSES = new Set(["published", "unverified", "running"]);
const MAX_PRESET_TARGETS = 30;
const SQLITE_UTC_DATETIME_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;
const CONTROL_CHAR_PATTERN = /[\x00-\x1f\x7f]/;

/**
 * @param {string} message
 * @param {string} [code]
 * @param {number} [statusCode]
 */
function createStoreError(message, code = "CONTENT_BANK_INVALID", statusCode = 400) {
  /** @type {Error & { code?: string, statusCode?: number }} */
  const error = new Error(message);
  error.code = code;
  error.statusCode = statusCode;
  return error;
}

function clamp(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(Math.max(Math.trunc(number), min), max);
}

function parsePositiveId(value, label = "ID") {
  const numeric = Number(value);
  if (!Number.isSafeInteger(numeric) || numeric <= 0) {
    throw createStoreError(`${label} tidak valid.`, "INVALID_ID", 400);
  }
  return numeric;
}

function assertValidSpace(space) {
  if (typeof space !== "string") {
    throw createStoreError(
      "Parameter space wajib diisi ('growth' atau 'affiliate').",
      "INVALID_SPACE",
      400,
    );
  }
  const normalized = space.trim().toLowerCase();
  if (!ALLOWED_SPACES.has(normalized)) {
    throw createStoreError(
      "Parameter space wajib 'growth' atau 'affiliate'.",
      "INVALID_SPACE",
      400,
    );
  }
  return normalized;
}

function assertValidChannel(channel) {
  if (typeof channel !== "string") {
    throw createStoreError("Channel target tidak valid.", "INVALID_CHANNEL", 400);
  }
  const normalized = channel.trim().toLowerCase();
  if (!ALLOWED_CHANNELS.has(normalized)) {
    throw createStoreError(
      "Channel wajib salah satu dari: facebook, threads, instagram, x, youtube.",
      "INVALID_CHANNEL",
      400,
    );
  }
  return normalized;
}

function assertValidHttpsUrl(rawUrl) {
  if (typeof rawUrl !== "string") {
    throw createStoreError(
      "URL affiliate wajib berupa string HTTPS.",
      "INVALID_AFFILIATE_URL",
      400,
    );
  }
  const trimmed = rawUrl.trim();
  if (
    !trimmed ||
    trimmed.length > 2000 ||
    CONTROL_CHAR_PATTERN.test(trimmed) ||
    /\s/.test(trimmed)
  ) {
    throw createStoreError("URL affiliate tidak valid.", "INVALID_AFFILIATE_URL", 400);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw createStoreError("URL affiliate tidak valid.", "INVALID_AFFILIATE_URL", 400);
  }
  if (parsed.protocol !== "https:" || !parsed.hostname) {
    throw createStoreError(
      "URL affiliate wajib menggunakan protokol HTTPS.",
      "INVALID_AFFILIATE_URL",
      400,
    );
  }
  return parsed.toString();
}

function normalizeScheduledAt(value) {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    throw createStoreError("Format scheduledAt tidak valid.", "INVALID_SCHEDULED_AT", 400);
  }
  const raw = value.trim();
  if (!raw) return null;
  if (SQLITE_UTC_DATETIME_PATTERN.test(raw)) {
    const parsed = Date.parse(`${raw.replace(" ", "T")}Z`);
    if (!Number.isFinite(parsed)) {
      throw createStoreError("Tanggal jadwal tidak valid.", "INVALID_SCHEDULED_AT", 400);
    }
    return raw;
  }
  const withOffset = /\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:[+-]\d{2}:?\d{2}|Z)$/i.test(raw)
    ? raw
    : `${raw}+08:00`;
  const time = Date.parse(withOffset);
  if (!Number.isFinite(time)) {
    throw createStoreError("Tanggal jadwal tidak valid.", "INVALID_SCHEDULED_AT", 400);
  }
  return new Date(time).toISOString().replace("T", " ").slice(0, 19);
}

function computeContentBankHash(text, imagePath, videoPath = "") {
  const cleanVideo = String(videoPath || "").trim();
  const payload = cleanVideo
    ? `${String(text || "").trim()}\0${String(imagePath || "").trim()}\0${cleanVideo}`
    : `${String(text || "").trim()}\0${String(imagePath || "").trim()}`;
  return crypto.createHash("sha256").update(payload, "utf8").digest("hex");
}

function normalizeYouTubeMeta(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  let obj = raw;
  if (typeof raw === "string") {
    try {
      obj = JSON.parse(raw);
    } catch {
      throw createStoreError("Metadata YouTube tidak valid.", "INVALID_YOUTUBE_META", 400);
    }
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw createStoreError("Metadata YouTube harus berupa objek.", "INVALID_YOUTUBE_META", 400);
  }
  const format =
    String(obj.format || "shorts")
      .trim()
      .toLowerCase() === "video"
      ? "video"
      : "shorts";
  const rawPrivacy = String(obj.privacyStatus || "private")
    .trim()
    .toLowerCase();
  const privacyStatus = ["private", "unlisted", "public"].includes(rawPrivacy)
    ? rawPrivacy
    : "private";
  const rawTags = Array.isArray(obj.tags)
    ? obj.tags
    : typeof obj.tags === "string"
      ? obj.tags.split(",")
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
  const categoryId =
    String(obj.categoryId || "22")
      .trim()
      .slice(0, 10) || "22";
  const madeForKids = Boolean(obj.madeForKids);
  return { format, privacyStatus, tags, categoryId, madeForKids };
}

function parseYouTubeMetaRow(jsonText) {
  if (!jsonText) return null;
  try {
    const parsed = JSON.parse(jsonText);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function normalizePresetName(name) {
  if (typeof name !== "string") {
    throw createStoreError("Nama preset wajib 1-80 karakter.", "INVALID_PRESET_NAME", 400);
  }
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 80) {
    throw createStoreError("Nama preset wajib 1-80 karakter.", "INVALID_PRESET_NAME", 400);
  }
  return trimmed;
}

function normalizePresetTargets(targets) {
  if (targets === undefined) return [];
  if (!Array.isArray(targets)) {
    throw createStoreError(
      "Daftar target preset harus berupa array.",
      "INVALID_PRESET_TARGETS",
      400,
    );
  }
  if (targets.length > MAX_PRESET_TARGETS) {
    throw createStoreError(
      `Maksimal ${MAX_PRESET_TARGETS} target per preset.`,
      "PRESET_TARGET_LIMIT",
      400,
    );
  }
  const seen = new Set();
  const normalized = [];
  for (const entry of targets) {
    if (!entry || typeof entry !== "object") {
      throw createStoreError("Item target preset tidak valid.", "INVALID_PRESET_TARGETS", 400);
    }
    const channel = assertValidChannel(entry.channel);
    const rawAccountId = entry.accountId ?? entry.account_id;
    const accountId = typeof rawAccountId === "string" ? rawAccountId.trim() : "";
    if (!accountId || accountId.length > 120) {
      throw createStoreError("accountId target wajib 1-120 karakter.", "INVALID_ACCOUNT_ID", 400);
    }
    const dedupeKey = `${channel}\0${accountId}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    normalized.push({ channel, accountId });
  }
  return normalized;
}

function parsePresetRow(row) {
  if (!row) return null;
  let targets = [];
  try {
    const parsed = JSON.parse(row.targets_json || "[]");
    if (Array.isArray(parsed)) targets = parsed;
  } catch {
    targets = [];
  }
  return {
    ...row,
    targets,
  };
}

function listAccountPresets() {
  return db
    .prepare("SELECT * FROM account_presets ORDER BY updated_at DESC, id DESC")
    .all()
    .map(parsePresetRow);
}

function getAccountPreset(id) {
  const numericId = parsePositiveId(id, "ID preset");
  const row = db.prepare("SELECT * FROM account_presets WHERE id = ?").get(numericId);
  return parsePresetRow(row);
}

/**
 * @param {{ name?: string, targets?: any[] }} [options]
 */
function createAccountPreset({ name = "", targets = [] } = {}) {
  const safeName = normalizePresetName(name);
  const safeTargets = normalizePresetTargets(targets);
  const result = db
    .prepare(
      `INSERT INTO account_presets (name, targets_json)
       VALUES (?, ?)`,
    )
    .run(safeName, JSON.stringify(safeTargets));
  return getAccountPreset(Number(result.lastInsertRowid));
}

/**
 * @param {number | string} id
 * @param {{ name?: string, targets?: any[] }} [patch]
 */
function updateAccountPreset(id, { name = undefined, targets = undefined } = {}) {
  const numericId = parsePositiveId(id, "ID preset");
  const existing = getAccountPreset(numericId);
  if (!existing) return null;

  const nextName = name !== undefined ? normalizePresetName(name) : existing.name;
  const nextTargets =
    targets !== undefined ? normalizePresetTargets(targets) : existing.targets || [];

  db.prepare(
    `UPDATE account_presets
     SET name = ?, targets_json = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
  ).run(nextName, JSON.stringify(nextTargets), numericId);

  return getAccountPreset(numericId);
}

function deleteAccountPreset(id) {
  const numericId = parsePositiveId(id, "ID preset");
  return db.prepare("DELETE FROM account_presets WHERE id = ?").run(numericId).changes === 1;
}

function normalizeAffiliateName(name) {
  if (typeof name !== "string") {
    throw createStoreError(
      "Nama item affiliate wajib 1-160 karakter.",
      "INVALID_AFFILIATE_NAME",
      400,
    );
  }
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 160) {
    throw createStoreError(
      "Nama item affiliate wajib 1-160 karakter.",
      "INVALID_AFFILIATE_NAME",
      400,
    );
  }
  return trimmed;
}

function normalizeAffiliateProgram(program, { defaultValue = "shopee" } = {}) {
  if (program === undefined || program === null || program === "") return defaultValue;
  if (typeof program !== "string") {
    throw createStoreError("Program affiliate tidak valid.", "INVALID_AFFILIATE_PROGRAM", 400);
  }
  const normalized = program.trim().toLowerCase();
  if (!ALLOWED_PROGRAMS.has(normalized)) {
    throw createStoreError(
      "Program affiliate wajib salah satu dari: shopee, tiktok, tokopedia, lazada, other.",
      "INVALID_AFFILIATE_PROGRAM",
      400,
    );
  }
  return normalized;
}

function normalizeAffiliateScore(score, { defaultValue = 0 } = {}) {
  if (score === undefined || score === null || score === "") return defaultValue;
  const numeric = Number(score);
  if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
    throw createStoreError("Skor affiliate wajib angka 0-100.", "INVALID_AFFILIATE_SCORE", 400);
  }
  return Math.round(numeric);
}

function normalizeAffiliateStatus(status, { defaultValue = "active" } = {}) {
  if (status === undefined || status === null || status === "") return defaultValue;
  if (typeof status !== "string") {
    throw createStoreError("Status affiliate tidak valid.", "INVALID_AFFILIATE_STATUS", 400);
  }
  const normalized = status.trim().toLowerCase();
  if (!ALLOWED_AFFILIATE_STATUSES.has(normalized)) {
    throw createStoreError(
      "Status affiliate wajib salah satu dari: active, paused, archived.",
      "INVALID_AFFILIATE_STATUS",
      400,
    );
  }
  return normalized;
}

function listAffiliateItems({ status = null, program = null, limit = 100 } = {}) {
  const safeLimit = clamp(limit, 100, 1, 200);
  const conditions = [];
  const params = [];
  if (status !== null && status !== undefined && status !== "") {
    conditions.push("status = ?");
    params.push(normalizeAffiliateStatus(status));
  }
  if (program !== null && program !== undefined && program !== "") {
    conditions.push("program = ?");
    params.push(normalizeAffiliateProgram(program));
  }
  const whereClause = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  return db
    .prepare(
      `SELECT * FROM affiliate_items
       ${whereClause}
       ORDER BY score DESC, updated_at DESC, id DESC
       LIMIT ?`,
    )
    .all(...params, safeLimit);
}

function getAffiliateItem(id) {
  const numericId = parsePositiveId(id, "ID item affiliate");
  return db.prepare("SELECT * FROM affiliate_items WHERE id = ?").get(numericId) || null;
}

/**
 * @param {Record<string, any>} [data]
 */
function createAffiliateItem(data = {}) {
  if (!data || typeof data !== "object") {
    throw createStoreError("Payload item affiliate tidak valid.", "INVALID_AFFILIATE_PAYLOAD", 400);
  }
  const name = normalizeAffiliateName(data.name);
  const url = assertValidHttpsUrl(data.url);
  const program = normalizeAffiliateProgram(data.program, { defaultValue: "shopee" });
  const commission = String(data.commission ?? "")
    .trim()
    .slice(0, 120);
  const keywords = String(data.keywords ?? "")
    .trim()
    .slice(0, 500);
  const talkingPoints = String(data.talkingPoints ?? data.talking_points ?? "")
    .trim()
    .slice(0, 2000);
  const rawDisclosure = data.disclosure === undefined ? "#ad" : data.disclosure;
  const disclosure = String(rawDisclosure ?? "")
    .trim()
    .slice(0, 120);
  const rawImagePath = data.imagePath ?? data.image_path;
  const imagePath =
    rawImagePath === undefined || rawImagePath === null || String(rawImagePath).trim() === ""
      ? null
      : String(rawImagePath).trim().slice(0, 1000);
  const score = normalizeAffiliateScore(data.score, { defaultValue: 0 });
  const status = normalizeAffiliateStatus(data.status, { defaultValue: "active" });

  const result = db
    .prepare(
      `INSERT INTO affiliate_items
       (name, url, program, commission, keywords, talking_points, disclosure, image_path, score, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      name,
      url,
      program,
      commission,
      keywords,
      talkingPoints,
      disclosure,
      imagePath,
      score,
      status,
    );

  return getAffiliateItem(Number(result.lastInsertRowid));
}

/**
 * @param {number | string} id
 * @param {Record<string, any>} [patch]
 */
function updateAffiliateItem(id, patch = {}) {
  const numericId = parsePositiveId(id, "ID item affiliate");
  const existing = getAffiliateItem(numericId);
  if (!existing) return null;
  if (!patch || typeof patch !== "object") {
    throw createStoreError(
      "Payload update affiliate tidak valid.",
      "INVALID_AFFILIATE_PAYLOAD",
      400,
    );
  }

  const name = patch.name !== undefined ? normalizeAffiliateName(patch.name) : existing.name;
  const url = patch.url !== undefined ? assertValidHttpsUrl(patch.url) : existing.url;
  const program =
    patch.program !== undefined
      ? normalizeAffiliateProgram(patch.program, { defaultValue: existing.program })
      : existing.program;
  const commission =
    patch.commission !== undefined
      ? String(patch.commission ?? "")
          .trim()
          .slice(0, 120)
      : existing.commission;
  const keywords =
    patch.keywords !== undefined
      ? String(patch.keywords ?? "")
          .trim()
          .slice(0, 500)
      : existing.keywords;
  const rawTalkingPoints =
    patch.talkingPoints !== undefined ? patch.talkingPoints : patch.talking_points;
  const talkingPoints =
    rawTalkingPoints !== undefined
      ? String(rawTalkingPoints ?? "")
          .trim()
          .slice(0, 2000)
      : existing.talking_points;
  const disclosure =
    patch.disclosure !== undefined
      ? String(patch.disclosure ?? "")
          .trim()
          .slice(0, 120)
      : existing.disclosure;
  const hasImagePatch = patch.imagePath !== undefined || patch.image_path !== undefined;
  const rawImagePath = patch.imagePath !== undefined ? patch.imagePath : patch.image_path;
  const imagePath = hasImagePatch
    ? rawImagePath === null || String(rawImagePath ?? "").trim() === ""
      ? null
      : String(rawImagePath).trim().slice(0, 1000)
    : existing.image_path;

  const hasVideoPatch = patch.videoPath !== undefined || patch.video_path !== undefined;
  const rawVideoPath = patch.videoPath !== undefined ? patch.videoPath : patch.video_path;
  const videoPath = hasVideoPatch
    ? rawVideoPath === null || String(rawVideoPath ?? "").trim() === ""
      ? null
      : String(rawVideoPath).trim().slice(0, 1000)
    : existing.video_path || null;

  const hasYoutubeMetaPatch =
    patch.youtubeMeta !== undefined ||
    patch.youtube_meta !== undefined ||
    patch.youtube_meta_json !== undefined;
  const rawYoutubeMeta =
    patch.youtubeMeta !== undefined
      ? patch.youtubeMeta
      : patch.youtube_meta !== undefined
        ? patch.youtube_meta
        : patch.youtube_meta_json;
  const youtubeMetaJson = hasYoutubeMetaPatch
    ? (() => {
        const normalized = normalizeYouTubeMeta(rawYoutubeMeta);
        return normalized ? JSON.stringify(normalized) : null;
      })()
    : existing.youtube_meta_json || null;
  const score =
    patch.score !== undefined
      ? normalizeAffiliateScore(patch.score, { defaultValue: existing.score })
      : existing.score;
  const status =
    patch.status !== undefined
      ? normalizeAffiliateStatus(patch.status, { defaultValue: existing.status })
      : existing.status;

  db.prepare(
    `UPDATE affiliate_items
     SET name = ?, url = ?, program = ?, commission = ?, keywords = ?,
         talking_points = ?, disclosure = ?, image_path = ?, score = ?, status = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
  ).run(
    name,
    url,
    program,
    commission,
    keywords,
    talkingPoints,
    disclosure,
    imagePath,
    score,
    status,
    numericId,
  );

  return getAffiliateItem(numericId);
}

function deleteAffiliateItem(id) {
  const numericId = parsePositiveId(id, "ID item affiliate");
  return db.prepare("DELETE FROM affiliate_items WHERE id = ?").run(numericId).changes === 1;
}

function normalizeBankTargetsInput(targets) {
  if (targets === undefined || targets === null) return [];
  if (!Array.isArray(targets)) {
    throw createStoreError("Daftar target harus berupa array.", "INVALID_TARGETS", 400);
  }
  if (targets.length > MAX_PRESET_TARGETS) {
    throw createStoreError(
      `Maksimal ${MAX_PRESET_TARGETS} target per konten.`,
      "TARGET_LIMIT_EXCEEDED",
      400,
    );
  }
  return targets.map((entry) => {
    if (!entry || typeof entry !== "object") {
      throw createStoreError("Item target tidak valid.", "INVALID_TARGETS", 400);
    }
    const channel = assertValidChannel(entry.channel);
    const rawAccountId = entry.accountId ?? entry.account_id;
    const accountId = typeof rawAccountId === "string" ? rawAccountId.trim() : "";
    if (!accountId || accountId.length > 120) {
      throw createStoreError("accountId target wajib 1-120 karakter.", "INVALID_ACCOUNT_ID", 400);
    }
    const scheduledAt = normalizeScheduledAt(entry.scheduledAt ?? entry.scheduled_at);
    return {
      id: entry.id != null ? Number(entry.id) : null,
      channel,
      accountId,
      scheduledAt,
    };
  });
}

function attachTargetsToItems(items) {
  if (!items.length) return [];
  const itemIds = items.map((item) => item.id);
  const placeholders = itemIds.map(() => "?").join(", ");
  const targetRows = db
    .prepare(
      `SELECT * FROM content_bank_targets
       WHERE item_id IN (${placeholders})
       ORDER BY id ASC`,
    )
    .all(...itemIds);
  const byItem = new Map();
  for (const row of targetRows) {
    const list = byItem.get(row.item_id) || [];
    list.push(row);
    byItem.set(row.item_id, list);
  }
  return items.map((item) => ({
    ...item,
    youtube_meta: parseYouTubeMetaRow(item.youtube_meta_json),
    targets: byItem.get(item.id) || [],
  }));
}

/**
 * @param {{ space?: string, status?: string | null, channel?: string | null, limit?: number | string }} [options]
 */
function listContentBankItems({ space = "", status = null, channel = null, limit = 100 } = {}) {
  const validSpace = assertValidSpace(space);
  const safeLimit = clamp(limit, 100, 1, 200);
  const conditions = ["i.space = ?"];
  const params = [validSpace];

  if (status !== null && status !== undefined && status !== "") {
    const normalizedStatus = String(status).trim().toLowerCase();
    if (!ALLOWED_ITEM_STATUSES.has(normalizedStatus)) {
      throw createStoreError("Filter status konten tidak valid.", "INVALID_STATUS", 400);
    }
    conditions.push("i.status = ?");
    params.push(normalizedStatus);
  }

  if (channel !== null && channel !== undefined && channel !== "") {
    const validChannel = assertValidChannel(channel);
    conditions.push(
      "EXISTS (SELECT 1 FROM content_bank_targets t WHERE t.item_id = i.id AND t.channel = ?)",
    );
    params.push(validChannel);
  }

  const rows = db
    .prepare(
      `SELECT i.* FROM content_bank_items i
       WHERE ${conditions.join(" AND ")}
       ORDER BY i.updated_at DESC, i.id DESC
       LIMIT ?`,
    )
    .all(...params, safeLimit);

  return attachTargetsToItems(rows);
}

function getContentBankItem(id) {
  const numericId = parsePositiveId(id, "ID item Bank Konten");
  const item = db.prepare("SELECT * FROM content_bank_items WHERE id = ?").get(numericId);
  if (!item) return null;
  const targets = db
    .prepare("SELECT * FROM content_bank_targets WHERE item_id = ? ORDER BY id ASC")
    .all(numericId);
  return {
    ...item,
    youtube_meta: parseYouTubeMetaRow(item.youtube_meta_json),
    targets,
  };
}

const createContentBankItemTransaction = db.transaction((payload) => {
  const {
    space,
    title,
    text,
    imagePath,
    videoPath,
    youtubeMetaJson,
    affiliateItemId,
    pillar,
    targets,
  } = payload;
  const expectedHash = computeContentBankHash(text, imagePath, videoPath);
  const initialStatus = targets.some((t) => Boolean(t.scheduledAt)) ? "scheduled" : "draft";

  const itemResult = db
    .prepare(
      `INSERT INTO content_bank_items
       (space, title, text, image_path, video_path, youtube_meta_json, affiliate_item_id, pillar, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      space,
      title,
      text,
      imagePath,
      videoPath,
      youtubeMetaJson,
      affiliateItemId,
      pillar,
      initialStatus,
    );
  const itemId = Number(itemResult.lastInsertRowid);

  const insertTarget = db.prepare(
    `INSERT INTO content_bank_targets
     (item_id, channel, account_id, scheduled_at, status, expected_hash)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );

  for (const target of targets) {
    const targetStatus = target.scheduledAt ? "scheduled" : "draft";
    insertTarget.run(
      itemId,
      target.channel,
      target.accountId,
      target.scheduledAt,
      targetStatus,
      expectedHash,
    );
  }

  return itemId;
});

/**
 * @param {Record<string, any>} [data]
 */
function createContentBankItem(data = {}) {
  if (!data || typeof data !== "object") {
    throw createStoreError("Payload konten tidak valid.", "INVALID_CONTENT_PAYLOAD", 400);
  }
  const space = assertValidSpace(data.space);
  const title = String(data.title ?? "")
    .trim()
    .slice(0, 200);
  const text = typeof data.text === "string" ? data.text.trim() : "";
  if (!text || text.length > 5000) {
    throw createStoreError("Teks konten wajib 1-5000 karakter.", "INVALID_CONTENT_TEXT", 400);
  }
  const rawImagePath = data.imagePath !== undefined ? data.imagePath : data.image_path;
  const imagePath =
    rawImagePath === undefined || rawImagePath === null || String(rawImagePath).trim() === ""
      ? null
      : String(rawImagePath).trim().slice(0, 1000);
  const rawVideoPath = data.videoPath !== undefined ? data.videoPath : data.video_path;
  const videoPath =
    rawVideoPath === undefined || rawVideoPath === null || String(rawVideoPath).trim() === ""
      ? null
      : String(rawVideoPath).trim().slice(0, 1000);
  const rawYoutubeMeta =
    data.youtubeMeta !== undefined
      ? data.youtubeMeta
      : data.youtube_meta !== undefined
        ? data.youtube_meta
        : data.youtube_meta_json;
  const normalizedYoutubeMeta = normalizeYouTubeMeta(rawYoutubeMeta);
  const youtubeMetaJson = normalizedYoutubeMeta ? JSON.stringify(normalizedYoutubeMeta) : null;
  const rawAffiliateId =
    data.affiliateItemId !== undefined ? data.affiliateItemId : data.affiliate_item_id;
  const affiliateItemId =
    rawAffiliateId === undefined || rawAffiliateId === null || rawAffiliateId === ""
      ? null
      : parsePositiveId(rawAffiliateId, "affiliateItemId");
  const pillar = String(data.pillar ?? "")
    .trim()
    .slice(0, 100);
  const targets = normalizeBankTargetsInput(data.targets);

  const itemId = createContentBankItemTransaction.immediate({
    space,
    title,
    text,
    imagePath,
    videoPath,
    youtubeMetaJson,
    affiliateItemId,
    pillar,
    targets,
  });

  return getContentBankItem(itemId);
}

const updateContentBankItemTransaction = db.transaction((numericId, patch) => {
  const existing = db.prepare("SELECT * FROM content_bank_items WHERE id = ?").get(numericId);
  if (!existing) return false;

  const space = patch.space !== undefined ? assertValidSpace(patch.space) : existing.space;
  const title =
    patch.title !== undefined
      ? String(patch.title ?? "")
          .trim()
          .slice(0, 200)
      : existing.title;
  const text =
    patch.text !== undefined
      ? typeof patch.text === "string"
        ? patch.text.trim()
        : ""
      : existing.text;
  if (!text || text.length > 5000) {
    throw createStoreError("Teks konten wajib 1-5000 karakter.", "INVALID_CONTENT_TEXT", 400);
  }

  const hasImagePatch = patch.imagePath !== undefined || patch.image_path !== undefined;
  const rawImagePath = patch.imagePath !== undefined ? patch.imagePath : patch.image_path;
  const imagePath = hasImagePatch
    ? rawImagePath === null || String(rawImagePath ?? "").trim() === ""
      ? null
      : String(rawImagePath).trim().slice(0, 1000)
    : existing.image_path;

  const hasVideoPatch = patch.videoPath !== undefined || patch.video_path !== undefined;
  const rawVideoPath = patch.videoPath !== undefined ? patch.videoPath : patch.video_path;
  const videoPath = hasVideoPatch
    ? rawVideoPath === null || String(rawVideoPath ?? "").trim() === ""
      ? null
      : String(rawVideoPath).trim().slice(0, 1000)
    : existing.video_path || null;

  const hasYoutubeMetaPatch =
    patch.youtubeMeta !== undefined ||
    patch.youtube_meta !== undefined ||
    patch.youtube_meta_json !== undefined;
  const rawYoutubeMeta =
    patch.youtubeMeta !== undefined
      ? patch.youtubeMeta
      : patch.youtube_meta !== undefined
        ? patch.youtube_meta
        : patch.youtube_meta_json;
  const youtubeMetaJson = hasYoutubeMetaPatch
    ? (() => {
        const normalized = normalizeYouTubeMeta(rawYoutubeMeta);
        return normalized ? JSON.stringify(normalized) : null;
      })()
    : existing.youtube_meta_json || null;

  const hasAffiliatePatch =
    patch.affiliateItemId !== undefined || patch.affiliate_item_id !== undefined;
  const rawAffiliateId =
    patch.affiliateItemId !== undefined ? patch.affiliateItemId : patch.affiliate_item_id;
  const affiliateItemId = hasAffiliatePatch
    ? rawAffiliateId === null || rawAffiliateId === ""
      ? null
      : parsePositiveId(rawAffiliateId, "affiliateItemId")
    : existing.affiliate_item_id;

  const pillar =
    patch.pillar !== undefined
      ? String(patch.pillar ?? "")
          .trim()
          .slice(0, 100)
      : existing.pillar;

  let status = existing.status;
  if (patch.status !== undefined) {
    const normalizedStatus = String(patch.status).trim().toLowerCase();
    if (!ALLOWED_ITEM_STATUSES.has(normalizedStatus)) {
      throw createStoreError("Status konten tidak valid.", "INVALID_STATUS", 400);
    }
    status = normalizedStatus;
  }

  const expectedHash = computeContentBankHash(text, imagePath, videoPath);

  db.prepare(
    `UPDATE content_bank_items
     SET space = ?, title = ?, text = ?, image_path = ?, video_path = ?, youtube_meta_json = ?,
         affiliate_item_id = ?, pillar = ?, status = ?,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
  ).run(
    space,
    title,
    text,
    imagePath,
    videoPath,
    youtubeMetaJson,
    affiliateItemId,
    pillar,
    status,
    numericId,
  );

  // Recompute expected_hash only on editable targets; never touch published/unverified/running.
  db.prepare(
    `UPDATE content_bank_targets
     SET expected_hash = ?, updated_at = CURRENT_TIMESTAMP
     WHERE item_id = ? AND status IN ('draft', 'scheduled')`,
  ).run(expectedHash, numericId);

  if (patch.targets !== undefined) {
    const incomingTargets = normalizeBankTargetsInput(patch.targets);
    const currentTargets = db
      .prepare("SELECT * FROM content_bank_targets WHERE item_id = ?")
      .all(numericId);
    const protectedIds = new Set(
      currentTargets
        .filter((row) => PROTECTED_TARGET_STATUSES.has(row.status))
        .map((row) => Number(row.id)),
    );

    db.prepare(
      `DELETE FROM content_bank_targets
       WHERE item_id = ? AND status IN ('draft', 'scheduled')`,
    ).run(numericId);

    const insertTarget = db.prepare(
      `INSERT INTO content_bank_targets
       (item_id, channel, account_id, scheduled_at, status, expected_hash)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );

    for (const target of incomingTargets) {
      if (target.id && protectedIds.has(target.id)) continue;
      const targetStatus = target.scheduledAt ? "scheduled" : "draft";
      insertTarget.run(
        numericId,
        target.channel,
        target.accountId,
        target.scheduledAt,
        targetStatus,
        expectedHash,
      );
    }
  }

  return true;
});

/**
 * @param {number | string} id
 * @param {Record<string, any>} [patch]
 */
function updateContentBankItem(id, patch = {}) {
  const numericId = parsePositiveId(id, "ID item Bank Konten");
  if (!patch || typeof patch !== "object") {
    throw createStoreError("Payload update konten tidak valid.", "INVALID_CONTENT_PAYLOAD", 400);
  }
  const updated = updateContentBankItemTransaction.immediate(numericId, patch);
  if (!updated) return null;
  return getContentBankItem(numericId);
}

function deleteContentBankItem(id) {
  const numericId = parsePositiveId(id, "ID item Bank Konten");
  return db.prepare("DELETE FROM content_bank_items WHERE id = ?").run(numericId).changes === 1;
}

function getContentBankTarget(targetId) {
  const numericId = parsePositiveId(targetId, "ID target");
  return (
    db
      .prepare(
        `SELECT t.*, i.text, i.image_path, i.video_path, i.youtube_meta_json, i.space, i.title, i.affiliate_item_id, i.pillar
         FROM content_bank_targets t
         JOIN content_bank_items i ON i.id = t.item_id
         WHERE t.id = ?`,
      )
      .get(numericId) || null
  );
}

const claimContentBankTargetTransaction = db.transaction((numericId) => {
  const result = db
    .prepare(
      `UPDATE content_bank_targets
       SET status = 'running',
           attempted_at = CURRENT_TIMESTAMP,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status IN ('draft', 'scheduled')`,
    )
    .run(numericId);
  return result.changes === 1;
});

function claimContentBankTarget(targetId) {
  const numericId = parsePositiveId(targetId, "ID target");
  return claimContentBankTargetTransaction.immediate(numericId);
}

const finishContentBankTargetTransaction = db.transaction(
  (numericId, { status, postUrl, error }) => {
    const result = db
      .prepare(
        `UPDATE content_bank_targets
       SET status = ?,
           post_url = COALESCE(?, post_url),
           error = ?,
           posted_at = CASE WHEN ? IN ('published', 'unverified') THEN CURRENT_TIMESTAMP ELSE posted_at END,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = ? AND status = 'running'`,
      )
      .run(
        status,
        postUrl ? String(postUrl).slice(0, 1000) : null,
        error ? String(error).slice(0, 1000) : null,
        status,
        numericId,
      );
    if (result.changes !== 1) return false;

    if (status === "published") {
      const target = db
        .prepare("SELECT item_id FROM content_bank_targets WHERE id = ?")
        .get(numericId);
      if (target?.item_id) {
        const remaining = db
          .prepare(
            `SELECT 1 FROM content_bank_targets
           WHERE item_id = ? AND status IN ('draft', 'scheduled', 'running')
           LIMIT 1`,
          )
          .get(target.item_id);
        if (!remaining) {
          db.prepare(
            `UPDATE content_bank_items
           SET status = 'published', updated_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          ).run(target.item_id);
        }
      }
    }
    return true;
  },
);

/**
 * @param {number | string} targetId
 * @param {{ status?: string, postUrl?: string | null, error?: string | null }} [outcome]
 */
function finishContentBankTarget(targetId, { status = "", postUrl = null, error = null } = {}) {
  const numericId = parsePositiveId(targetId, "ID target");
  if (!ALLOWED_FINISH_STATUSES.has(status)) {
    throw createStoreError("Status akhir target tidak valid.", "INVALID_FINISH_STATUS", 400);
  }
  return finishContentBankTargetTransaction.immediate(numericId, { status, postUrl, error });
}

function cancelContentBankTarget(targetId) {
  const numericId = parsePositiveId(targetId, "ID target");
  return (
    db
      .prepare(
        `UPDATE content_bank_targets
         SET status = 'cancelled', updated_at = CURRENT_TIMESTAMP
         WHERE id = ? AND status = 'scheduled'`,
      )
      .run(numericId).changes === 1
  );
}

function getDueContentBankTargets() {
  return db
    .prepare(
      `SELECT t.*, i.text, i.image_path, i.video_path, i.youtube_meta_json, i.space, i.title
       FROM content_bank_targets t
       JOIN content_bank_items i ON i.id = t.item_id
       WHERE t.status = 'scheduled'
         AND t.scheduled_at IS NOT NULL
         AND t.scheduled_at <= datetime('now')
       ORDER BY t.scheduled_at ASC, t.id ASC`,
    )
    .all();
}

function markMissedContentBankTargets({ onStartup = false } = {}) {
  return db
    .prepare(
      `UPDATE content_bank_targets
       SET status = 'missed',
           error = 'Jadwal terlewat saat aplikasi tidak berjalan atau terlambat; tidak dikirim',
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'scheduled'
         AND scheduled_at IS NOT NULL
         AND scheduled_at < datetime('now', ?)`,
    )
    .run(onStartup ? "-0 seconds" : "-60 seconds").changes;
}

function interruptContentBankTargets() {
  return db
    .prepare(
      `UPDATE content_bank_targets
       SET status = 'unverified',
           error = 'Proses terputus; periksa riwayat channel sebelum mencoba lagi',
           updated_at = CURRENT_TIMESTAMP
       WHERE status = 'running'`,
    )
    .run().changes;
}

module.exports = {
  ALLOWED_AFFILIATE_STATUSES,
  ALLOWED_CHANNELS,
  ALLOWED_FINISH_STATUSES,
  ALLOWED_ITEM_STATUSES,
  ALLOWED_PROGRAMS,
  ALLOWED_SPACES,
  MAX_PRESET_TARGETS,
  cancelContentBankTarget,
  claimContentBankTarget,
  computeContentBankHash,
  createAccountPreset,
  createAffiliateItem,
  createContentBankItem,
  deleteAccountPreset,
  deleteAffiliateItem,
  deleteContentBankItem,
  finishContentBankTarget,
  getAccountPreset,
  getAffiliateItem,
  getContentBankItem,
  getContentBankTarget,
  getDueContentBankTargets,
  interruptContentBankTargets,
  listAccountPresets,
  listAffiliateItems,
  listContentBankItems,
  markMissedContentBankTargets,
  updateAccountPreset,
  updateAffiliateItem,
  updateContentBankItem,
};
