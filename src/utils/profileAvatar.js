const fs = require("fs-extra");
const path = require("node:path");
const { detectImageType } = require("./imageTypes");

const PROFILES_ASSETS_DIR = path.resolve(__dirname, "../../assets/profiles");
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;
const AVATAR_EXTENSIONS = [".jpg", ".png", ".webp", ".gif"];

function isBlockedHost(hostname) {
  const host = String(hostname || "")
    .trim()
    .toLowerCase();
  if (!host) return true;
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "[::1]" ||
    host === "0.0.0.0" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host)) return true;
  if (/^169\.254\./.test(host)) return true;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return true;
  return false;
}

function isSafeHttpsImageUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return false;
    if (isBlockedHost(parsed.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

function sanitizeAvatarKey(channel, accountId) {
  const safeChannel = String(channel || "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 20);
  const safeId = String(accountId || "")
    .replace(/[^a-z0-9_-]/gi, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 60);
  if (!safeChannel || !safeId) return "";
  return `${safeChannel}_${safeId}`;
}

/**
 * @param {any} page
 * @param {string} rawUrl
 * @param {{channel?: string, accountId?: string, timeoutMs?: number, log?: any}} [options]
 */
async function saveProfileAvatarFromPage(
  page,
  rawUrl,
  { channel = "", accountId = "", timeoutMs = 10_000, log = null } = {},
) {
  if (!isSafeHttpsImageUrl(rawUrl)) return "";
  const safeKey = sanitizeAvatarKey(channel, accountId);
  if (!safeKey) return "";

  try {
    const contextRequest = page?.context?.()?.request;
    if (!contextRequest || typeof contextRequest.get !== "function") return "";
    const response = await contextRequest.get(rawUrl.trim(), { timeout: timeoutMs });
    if (!response || !response.ok()) return "";
    const body = await response.body();
    if (!Buffer.isBuffer(body) || body.length === 0 || body.length > MAX_AVATAR_BYTES) return "";
    const detected = detectImageType(body);
    if (!detected) return "";

    await fs.ensureDir(PROFILES_ASSETS_DIR);
    for (const ext of AVATAR_EXTENSIONS) {
      if (ext === detected.extension) continue;
      const oldPath = path.join(PROFILES_ASSETS_DIR, `${safeKey}${ext}`);
      if (await fs.pathExists(oldPath)) {
        await fs.remove(oldPath).catch(() => {});
      }
    }

    const fileName = `${safeKey}${detected.extension}`;
    const destPath = path.resolve(PROFILES_ASSETS_DIR, fileName);
    if (!destPath.startsWith(`${PROFILES_ASSETS_DIR}${path.sep}`)) return "";
    await fs.writeFile(destPath, body);
    return `/assets/profiles/${fileName}?v=${Date.now()}`;
  } catch (error) {
    if (log && typeof log.warn === "function") {
      log.warn(`Gagal menyimpan foto profil ${channel} (${accountId}): ${error.message}`);
    }
    return "";
  }
}

function removeProfileAvatar(avatarUrl) {
  if (typeof avatarUrl !== "string") return false;
  const cleanPath = avatarUrl.split("?")[0].trim();
  if (!cleanPath.startsWith("/assets/profiles/")) return false;
  const fileName = path.basename(cleanPath);
  if (!fileName || fileName.includes("..")) return false;
  const target = path.resolve(PROFILES_ASSETS_DIR, fileName);
  if (!target.startsWith(`${PROFILES_ASSETS_DIR}${path.sep}`)) return false;
  try {
    if (fs.existsSync(target)) {
      fs.removeSync(target);
      return true;
    }
  } catch {
    // Best-effort cleanup
  }
  return false;
}

module.exports = {
  PROFILES_ASSETS_DIR,
  isSafeHttpsImageUrl,
  removeProfileAvatar,
  sanitizeAvatarKey,
  saveProfileAvatarFromPage,
};
