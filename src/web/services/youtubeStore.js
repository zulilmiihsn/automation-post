// @ts-check
const { db } = require("./database");
const { decryptSecret, encryptSecret } = require("../../utils/secretBox");

const ALLOWED_UPLOAD_STATUSES = new Set(["uploading", "published", "scheduled", "failed"]);

/**
 * Strips sensitive OAuth tokens before returning to API/UI layers.
 * @param {Record<string, any> | null | undefined} row
 */
function parsePublicAccount(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    channel_id: row.channel_id || null,
    channel_title: row.channel_title || null,
    handle: row.handle || null,
    username: row.handle ? String(row.handle).replace(/^@/, "") : null,
    avatar_url: row.avatar_url || null,
    linked: Boolean(row.linked && row.refresh_token),
    is_active: row.is_active !== 0,
    last_login_at: row.last_login_at || null,
    last_error: row.last_error || null,
    created_at: row.created_at || null,
  };
}

function nextYouTubeAccountId() {
  const rows = db.prepare("SELECT id FROM youtube_accounts").all();
  const max = rows.reduce((current, row) => {
    const match = String(row.id || "").match(/^yt_(\d+)$/);
    return match ? Math.max(current, Number(match[1])) : current;
  }, 0);
  return `yt_${max + 1}`;
}

function listYouTubeAccounts() {
  return db.prepare("SELECT * FROM youtube_accounts ORDER BY id ASC").all().map(parsePublicAccount);
}

/**
 * @param {string} id
 */
function getYouTubeAccount(id) {
  const row = db.prepare("SELECT * FROM youtube_accounts WHERE id = ?").get(String(id || ""));
  return parsePublicAccount(row);
}

/**
 * Internal credential lookup for youtubeService (never send directly to HTTP response).
 * @param {string} id
 */
function getYouTubeAccountCredentials(id) {
  const row = db.prepare("SELECT * FROM youtube_accounts WHERE id = ?").get(String(id || ""));
  if (!row) return null;
  return {
    ...parsePublicAccount(row),
    refresh_token: decryptSecret(row.refresh_token || ""),
    access_token: decryptSecret(row.access_token || ""),
    token_expires_at: Number(row.token_expires_at || 0),
  };
}

/**
 * @param {string} name
 */
function addYouTubeAccount(name) {
  const id = nextYouTubeAccountId();
  const safeName =
    String(name || id)
      .trim()
      .slice(0, 100) || id;
  db.prepare(
    `INSERT INTO youtube_accounts (id, name, linked, is_active)
     VALUES (?, ?, 0, 1)`,
  ).run(id, safeName);
  return getYouTubeAccount(id);
}

/**
 * @param {string} id
 * @param {{
 *   refreshToken?: string | null,
 *   accessToken?: string | null,
 *   tokenExpiresAt?: number | null,
 *   channelId?: string | null,
 *   channelTitle?: string | null,
 *   handle?: string | null,
 *   avatarUrl?: string | null
 * }} payload
 */
function saveYouTubeOAuthTokens(id, payload = {}) {
  const existing = db.prepare("SELECT * FROM youtube_accounts WHERE id = ?").get(String(id || ""));
  if (!existing) return null;
  const nextRefresh = payload.refreshToken || existing.refresh_token || null;
  if (!nextRefresh) {
    throw new Error(
      "Google tidak mengembalikan refresh_token. Coba hubungkan ulang dengan consent penuh.",
    );
  }
  const nextTitle = payload.channelTitle
    ? String(payload.channelTitle).trim().slice(0, 120)
    : existing.channel_title;
  const nextHandle = payload.handle ? String(payload.handle).trim().slice(0, 100) : existing.handle;
  const nextAvatar = payload.avatarUrl
    ? String(payload.avatarUrl).trim().slice(0, 500)
    : existing.avatar_url;
  const nextName = nextTitle || existing.name;

  db.prepare(
    `UPDATE youtube_accounts
     SET name = ?,
         channel_id = COALESCE(?, channel_id),
         channel_title = ?,
         handle = ?,
         avatar_url = ?,
         refresh_token = ?,
         access_token = ?,
         token_expires_at = ?,
         linked = 1,
         last_login_at = CURRENT_TIMESTAMP,
         last_error = NULL
     WHERE id = ?`,
  ).run(
    nextName,
    payload.channelId ? String(payload.channelId).trim().slice(0, 120) : null,
    nextTitle || null,
    nextHandle || null,
    nextAvatar || null,
    encryptSecret(String(nextRefresh)),
    payload.accessToken
      ? encryptSecret(String(payload.accessToken))
      : existing.access_token || null,
    Number(payload.tokenExpiresAt || existing.token_expires_at || 0),
    String(id),
  );

  return getYouTubeAccount(id);
}

/**
 * @param {string} id
 * @param {{ accessToken: string, tokenExpiresAt: number }} payload
 */
function updateYouTubeAccessToken(id, { accessToken, tokenExpiresAt }) {
  return (
    db
      .prepare(
        `UPDATE youtube_accounts
         SET access_token = ?, token_expires_at = ?, last_error = NULL
         WHERE id = ?`,
      )
      .run(encryptSecret(String(accessToken)), Number(tokenExpiresAt || 0), String(id || ""))
      .changes === 1
  );
}

/**
 * @param {string} id
 * @param {boolean} isActive
 */
function setYouTubeAccountActive(id, isActive) {
  return (
    db
      .prepare("UPDATE youtube_accounts SET is_active = ? WHERE id = ?")
      .run(isActive ? 1 : 0, String(id || "")).changes === 1
  );
}

/**
 * @param {string} id
 * @param {string | null} errorMessage
 */
function markYouTubeAccountError(id, errorMessage) {
  return (
    db
      .prepare("UPDATE youtube_accounts SET last_error = ? WHERE id = ?")
      .run(errorMessage ? String(errorMessage).slice(0, 1000) : null, String(id || "")).changes ===
    1
  );
}

/**
 * @param {string} id
 */
function clearYouTubeAccountAuth(id) {
  return (
    db
      .prepare(
        `UPDATE youtube_accounts
         SET linked = 0,
             refresh_token = NULL,
             access_token = NULL,
             token_expires_at = NULL,
             last_error = NULL
         WHERE id = ?`,
      )
      .run(String(id || "")).changes === 1
  );
}

/**
 * @param {string} id
 */
function deleteYouTubeAccount(id) {
  return (
    db.prepare("DELETE FROM youtube_accounts WHERE id = ?").run(String(id || "")).changes === 1
  );
}

/**
 * @param {{
 *   accountId: string,
 *   contentItemId?: number | null,
 *   title: string,
 *   description?: string,
 *   format?: string,
 *   privacyStatus?: string,
 *   publishAt?: string | null,
 *   videoPath?: string | null,
 *   thumbnailPath?: string | null,
 *   status?: string
 * }} payload
 */
function recordYouTubeUpload(payload) {
  const status = ALLOWED_UPLOAD_STATUSES.has(String(payload.status || "uploading"))
    ? String(payload.status || "uploading")
    : "uploading";
  const result = db
    .prepare(
      `INSERT INTO youtube_uploads
       (account_id, content_item_id, title, description, format, privacy_status, publish_at, video_path, thumbnail_path, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      String(payload.accountId),
      payload.contentItemId ? Number(payload.contentItemId) : null,
      String(payload.title || "").slice(0, 120),
      String(payload.description || "").slice(0, 5000),
      payload.format === "shorts" ? "shorts" : "video",
      ["public", "unlisted", "private"].includes(String(payload.privacyStatus))
        ? String(payload.privacyStatus)
        : "private",
      payload.publishAt ? String(payload.publishAt).slice(0, 64) : null,
      payload.videoPath ? String(payload.videoPath).slice(0, 1000) : null,
      payload.thumbnailPath ? String(payload.thumbnailPath).slice(0, 1000) : null,
      status,
    );
  return db
    .prepare("SELECT * FROM youtube_uploads WHERE id = ?")
    .get(Number(result.lastInsertRowid));
}

/**
 * @param {number | string} uploadId
 * @param {{ status: string, videoId?: string | null, videoUrl?: string | null, error?: string | null }} outcome
 */
function finishYouTubeUpload(uploadId, { status, videoId = null, videoUrl = null, error = null }) {
  const safeStatus = ALLOWED_UPLOAD_STATUSES.has(status) ? status : "failed";
  db.prepare(
    `UPDATE youtube_uploads
     SET status = ?,
         video_id = COALESCE(?, video_id),
         video_url = COALESCE(?, video_url),
         error = ?,
         posted_at = CASE WHEN ? IN ('published', 'scheduled') THEN CURRENT_TIMESTAMP ELSE posted_at END
     WHERE id = ?`,
  ).run(
    safeStatus,
    videoId ? String(videoId).slice(0, 64) : null,
    videoUrl ? String(videoUrl).slice(0, 1000) : null,
    error ? String(error).slice(0, 1000) : null,
    safeStatus,
    Number(uploadId),
  );
  return db.prepare("SELECT * FROM youtube_uploads WHERE id = ?").get(Number(uploadId)) || null;
}

/**
 * @param {{ accountId?: string | null, limit?: number }} [options]
 */
function listYouTubeUploads({ accountId = null, limit = 50 } = {}) {
  const safeLimit = Math.max(1, Math.min(200, Math.trunc(Number(limit) || 50)));
  if (accountId) {
    return db
      .prepare("SELECT * FROM youtube_uploads WHERE account_id = ? ORDER BY id DESC LIMIT ?")
      .all(String(accountId), safeLimit);
  }
  return db.prepare("SELECT * FROM youtube_uploads ORDER BY id DESC LIMIT ?").all(safeLimit);
}

module.exports = {
  addYouTubeAccount,
  clearYouTubeAccountAuth,
  deleteYouTubeAccount,
  finishYouTubeUpload,
  getYouTubeAccount,
  getYouTubeAccountCredentials,
  listYouTubeAccounts,
  listYouTubeUploads,
  markYouTubeAccountError,
  recordYouTubeUpload,
  saveYouTubeOAuthTokens,
  setYouTubeAccountActive,
  updateYouTubeAccessToken,
};
