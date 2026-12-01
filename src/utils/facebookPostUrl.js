const { normalizeFacebookUrl } = require("./facebookUrl");

/**
 * Query params yang masih berguna saat URL postingan dibuka ulang.
 * Sisanya (__cft__, __tn__, mibextid, rdid, ...) adalah tracking dan boleh dibuang.
 */
const KEEP_PARAMS = {
  permalink: new Set(["story_fbid", "id"]),
  photo: new Set(["fbid", "id", "set"]),
  watch: new Set(["v"]),
};

function classifyPostPath(pathname) {
  const path = String(pathname || "").toLowerCase();
  if (path.includes("permalink.php")) return "permalink";
  if (path.startsWith("/photo") || path.includes("photo.php")) return "photo";
  if (path.startsWith("/watch")) return "watch";
  return "post";
}

/**
 * Bersihkan URL postingan Facebook dari parameter tracking.
 * Mengembalikan null kalau host/protokol tidak valid.
 *
 * @param {string} value
 * @returns {string|null}
 */
function cleanFacebookPostUrl(value) {
  const normalized = normalizeFacebookUrl(value);
  if (!normalized) return null;

  try {
    const url = new URL(normalized);
    const kind = classifyPostPath(url.pathname);
    const keep = KEEP_PARAMS[kind];
    const params = new URLSearchParams();

    if (keep) {
      for (const key of keep) {
        const param = url.searchParams.get(key);
        if (param) params.set(key, param);
      }
    }

    url.search = params.toString();
    url.hash = "";
    return url.href;
  } catch {
    return null;
  }
}

/**
 * Cek apakah URL terlihat seperti permalink postingan Facebook.
 * Dipakai sebagai filter awal sebelum URL dibersihkan.
 *
 * @param {string} value
 * @returns {boolean}
 */
function isFacebookPostUrl(value) {
  const normalized = normalizeFacebookUrl(value);
  if (!normalized) return false;

  const url = new URL(normalized);
  const path = url.pathname.toLowerCase();
  if (
    /\/(groups|messages|notifications|friends|reels|watch|stories|marketplace|business)\//.test(
      path,
    )
  ) {
    return false;
  }
  if (/\/(posts|share\/p)\//.test(path)) return true;
  if (/\/photos\//.test(path)) return true;
  if (path.includes("permalink.php") && url.searchParams.get("story_fbid")) return true;
  if (path.startsWith("/photo") && url.searchParams.get("fbid")) return true;
  return false;
}

module.exports = {
  cleanFacebookPostUrl,
  isFacebookPostUrl,
};
