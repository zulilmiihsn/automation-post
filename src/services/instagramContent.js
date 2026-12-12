const crypto = require("node:crypto");
const fs = require("node:fs");
const { resolveAssetPath } = require("../utils/assetFiles");

const MAX_CAPTION_LENGTH = 2200;
const MAX_POSTS_PER_RUN = 10;

function normalizeText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildInstagramCaption(listing, { maxLength = MAX_CAPTION_LENGTH } = {}) {
  const price = Number(String(listing?.price || "0").replace(/[^0-9]/g, "")) || 0;
  const title = normalizeText(listing?.title);
  if (!title) throw new Error("Judul listing Instagram wajib diisi.");
  const priceText = price > 0 ? ` — Rp${price.toLocaleString("id-ID")}` : "";
  const location = normalizeText(listing?.location);
  const base = `${title}${priceText}${location ? ` | ${location}` : ""}`;
  const description = normalizeText(listing?.description).slice(0, 900);
  const hashtags = ["#jualan", "#motor", "#bekas"]
    .concat(
      (Array.isArray(listing?.tags) ? listing.tags : String(listing?.tags || "").split(","))
        .map((tag) => String(tag).trim().replace(/^#/, ""))
        .filter(Boolean)
        .slice(0, 8)
        .map((tag) => `#${tag.replace(/\s+/g, "")}`),
    )
    .join(" ");
  const caption = description
    ? `${base}\n\n${description}\n\n${hashtags}`
    : `${base}\n\n${hashtags}`;
  const limit = Math.max(1, Math.min(Number(maxLength) || MAX_CAPTION_LENGTH, MAX_CAPTION_LENGTH));
  if (caption.length <= limit) return caption;
  return `${caption.slice(0, Math.max(1, limit - 3)).trimEnd()}...`;
}

function resolveInstagramImage(listing) {
  const photos = Array.isArray(listing?.photos) ? listing.photos : [];
  return typeof photos[0] === "string" ? resolveAssetPath(photos[0], { mustExist: true }) : null;
}

function getInstagramContentFingerprint(listing) {
  const image = resolveInstagramImage(listing);
  if (!image) return null;
  return crypto
    .createHash("sha256")
    .update(buildInstagramCaption(listing), "utf8")
    .update("\0")
    .update(fs.readFileSync(image))
    .digest("hex");
}

function normalizeListingIds(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  const ids = [];
  for (const item of value) {
    const id = Number(item);
    if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function selectListingsForInstagram(listings, { limit = 1, listingIds = [] } = {}) {
  const active = (Array.isArray(listings) ? listings : []).filter(
    (listing) => listing?.isActive !== false,
  );
  const requested = normalizeListingIds(listingIds);
  const byId = new Map(active.map((listing) => [Number(listing.id), listing]));
  const candidates = requested.length
    ? requested.map((id) => byId.get(id)).filter(Boolean)
    : [...active].sort((a, b) => Number(b.id) - Number(a.id));
  const safeLimit = Math.max(1, Math.min(Number(limit) || 1, MAX_POSTS_PER_RUN));
  return candidates.slice(0, safeLimit);
}

module.exports = {
  MAX_CAPTION_LENGTH,
  MAX_POSTS_PER_RUN,
  buildInstagramCaption,
  getInstagramContentFingerprint,
  normalizeListingIds,
  normalizeText,
  resolveInstagramImage,
  selectListingsForInstagram,
};
