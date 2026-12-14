const crypto = require("node:crypto");
const { resolveAssetPath } = require("../utils/assetFiles");

const MAX_POSTS_PER_RUN = 10;
const MAX_X_POST_LENGTH = 280;
const SHORT_CTA = "Minat? DM langsung.";
const EMOJI_PATTERN = /[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\uFE0F\u200D]/gu;

function normalizeText(value) {
  return String(value || "")
    .replace(EMOJI_PATTERN, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function truncateText(text, maxLength) {
  if (text.length <= maxLength) return text;
  if (maxLength <= 3) return text.slice(0, maxLength);
  return `${text.slice(0, maxLength - 3).trimEnd()}...`;
}

function buildXPostText(listing, { maxLength = MAX_X_POST_LENGTH } = {}) {
  const title = normalizeText(listing?.title);
  if (!title) throw new Error("Judul listing X wajib diisi.");
  const price = Number(String(listing?.price || "0").replace(/[^0-9]/g, "")) || 0;
  const priceText = price > 0 ? `Rp${price.toLocaleString("id-ID")}` : "";
  const condition = normalizeText(listing?.condition);
  const location = normalizeText(listing?.location);
  const description = normalizeText(listing?.description);

  const headline = priceText ? `${title} - ${priceText}` : title;
  const meta = [condition, location].filter(Boolean).join(" | ");
  const header = meta ? `${headline} | ${meta}` : headline;

  const limit = Math.max(1, Math.min(Number(maxLength) || MAX_X_POST_LENGTH, MAX_X_POST_LENGTH));
  const ctaBlock = `\n\n${SHORT_CTA}`;

  if (description) {
    const prefix = `${header}\n\n`;
    const availableDesc = limit - prefix.length - ctaBlock.length;
    if (availableDesc >= 12) {
      return `${prefix}${truncateText(description, availableDesc)}${ctaBlock}`;
    }
  }

  if (header.length + ctaBlock.length <= limit) {
    return `${header}${ctaBlock}`;
  }

  return truncateText(header, limit);
}

function resolveXImage(listing) {
  const photos = Array.isArray(listing?.photos) ? listing.photos : [];
  return typeof photos[0] === "string" ? resolveAssetPath(photos[0], { mustExist: true }) : null;
}

function getXContentFingerprint(listing) {
  const text = buildXPostText(listing);
  const imagePath = resolveXImage(listing) || "";
  return crypto
    .createHash("sha256")
    .update(text, "utf8")
    .update("\0")
    .update(imagePath, "utf8")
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

function selectListingsForX(listings, { limit = 1, listingIds = [] } = {}) {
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
  MAX_POSTS_PER_RUN,
  MAX_X_POST_LENGTH,
  buildXPostText,
  getXContentFingerprint,
  normalizeListingIds,
  normalizeText,
  resolveXImage,
  selectListingsForX,
};
