const { resolveAssetPath } = require("../utils/assetFiles");
const fs = require("node:fs");
const crypto = require("node:crypto");

const MAX_TEXT_LENGTH = 500;
const MAX_POSTS_PER_RUN = 10;
const LISTING_PROMO_REPLY =
  "Lagi cari motor seken berkualitas? Cek pilihan motor di https://belimotorsah.vercel.app — siapa tahu ada yang cocok buat kamu!";

function normalizeText(value) {
  return String(value || "")
    .replace(/\s+/g, " ")
    .trim();
}

function buildThreadsText(listing, { maxLength = MAX_TEXT_LENGTH } = {}) {
  const price = Number(String(listing?.price || "0").replace(/[^0-9]/g, "")) || 0;
  const title = normalizeText(listing?.title);
  if (!title) throw new Error("Judul listing Threads wajib diisi.");
  const priceText = price > 0 ? ` — Rp${price.toLocaleString("id-ID")}` : "";
  const location = normalizeText(listing?.location);
  const base = `${title}${priceText}${location ? ` | ${location}` : ""}`;
  const description = normalizeText(listing?.description).slice(0, 300);
  const text = description ? `${base}\n\n${description}` : base;
  const limit = Math.max(1, Math.min(Number(maxLength) || MAX_TEXT_LENGTH, MAX_TEXT_LENGTH));
  if (text.length <= limit) return text;
  return `${text.slice(0, Math.max(1, limit - 3)).trimEnd()}...`;
}

function resolveThreadsImage(listing) {
  const photos = Array.isArray(listing?.photos) ? listing.photos : [];
  return typeof photos[0] === "string" ? resolveAssetPath(photos[0], { mustExist: true }) : null;
}

function getThreadsContentFingerprint(listing) {
  const image = resolveThreadsImage(listing);
  if (!image) return null;
  return crypto
    .createHash("sha256")
    .update(buildThreadsText(listing), "utf8")
    .update("\0")
    .update(LISTING_PROMO_REPLY, "utf8")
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

function selectListingsForThreads(listings, { limit = 1, listingIds = [] } = {}) {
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
  MAX_TEXT_LENGTH,
  LISTING_PROMO_REPLY,
  buildThreadsText,
  getThreadsContentFingerprint,
  normalizeListingIds,
  normalizeText,
  resolveThreadsImage,
  selectListingsForThreads,
};
