const { resolveAssetPath } = require("../utils/assetFiles");

const MAX_TEXT_LENGTH = 500;
const MAX_POSTS_PER_RUN = 10;

function normalizeText(value) {
	return String(value || "")
		.replace(/\s+/g, " ")
		.trim();
}

function buildThreadsText(listing, { maxLength = MAX_TEXT_LENGTH } = {}) {
	const price = Number(String(listing?.price || "0").replace(/[^0-9]/g, "")) || 0;
	const priceText = price > 0 ? `Rp${price.toLocaleString("id-ID")}` : "Tanya harga";
	const location = normalizeText(listing?.location);
	const base = `${normalizeText(listing?.title) || "Untitled"} — ${priceText}${location ? ` | ${location}` : ""}`;
	const description = normalizeText(listing?.description).slice(0, 300);
	const text = description ? `${base}\n\n${description}` : base;
	const limit = Math.max(1, Math.min(Number(maxLength) || MAX_TEXT_LENGTH, MAX_TEXT_LENGTH));
	if (text.length <= limit) return text;
	return `${text.slice(0, Math.max(1, limit - 3)).trimEnd()}...`;
}

function resolveThreadsImage(listing) {
	const photos = Array.isArray(listing?.photos) ? listing.photos : [];
	for (const photo of photos) {
		const resolved = resolveAssetPath(String(photo), { mustExist: true });
		if (resolved) return resolved;
	}
	return null;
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
	const active = (Array.isArray(listings) ? listings : []).filter((listing) => listing?.isActive !== false);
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
	buildThreadsText,
	normalizeListingIds,
	normalizeText,
	resolveThreadsImage,
	selectListingsForThreads,
};
