const fs = require("node:fs");
const path = require("node:path");

const PROJECT_ROOT = path.resolve(__dirname, "../..");
const ASSETS_ROOT = path.resolve(PROJECT_ROOT, "assets");
const IMAGE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp"]);
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm"]);

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return (
    Boolean(relative) &&
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function resolveAssetPath(value, { mustExist = false, imageOnly = true, videoOnly = false } = {}) {
  if (typeof value !== "string" || !value.trim()) return null;

  const normalized = value.trim().replace(/^[/\\]+/, "");
  const candidate = path.resolve(PROJECT_ROOT, normalized);
  if (!isWithin(ASSETS_ROOT, candidate)) return null;
  const ext = path.extname(candidate).toLowerCase();
  if (videoOnly && !VIDEO_EXTENSIONS.has(ext)) return null;
  if (!videoOnly && imageOnly && !IMAGE_EXTENSIONS.has(ext)) return null;

  if (!fs.existsSync(candidate)) return mustExist ? null : candidate;

  try {
    const realAssetsRoot = fs.realpathSync(ASSETS_ROOT);
    const realCandidate = fs.realpathSync(candidate);
    if (!isWithin(realAssetsRoot, realCandidate) || !fs.statSync(realCandidate).isFile())
      return null;
    return realCandidate;
  } catch {
    return null;
  }
}

module.exports = { ASSETS_ROOT, IMAGE_EXTENSIONS, VIDEO_EXTENSIONS, resolveAssetPath };
