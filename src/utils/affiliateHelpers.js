// @ts-check

/**
 * Masks sensitive credentials/tokens without leaking secret contents.
 * @param {string} value
 */
function maskCredential(value) {
  const clean = String(value || "").trim();
  if (!clean) return "";
  if (clean.length <= 4) return "*".repeat(clean.length);
  if (clean.length <= 8) {
    return `${clean.slice(0, 1)}${"*".repeat(clean.length - 2)}${clean.slice(-1)}`;
  }
  return `${clean.slice(0, 2)}${"*".repeat(Math.min(8, clean.length - 4))}${clean.slice(-2)}`;
}

/**
 * Produces a canonical lowercase comparison key for HTTP(S) URLs.
 * @param {string} rawUrl
 */
function normalizeUrlKey(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    return `${parsed.origin}${parsed.pathname}${parsed.search}`.replace(/\/$/, "").toLowerCase();
  } catch {
    return String(rawUrl || "")
      .trim()
      .toLowerCase();
  }
}

module.exports = {
  maskCredential,
  normalizeUrlKey,
};
