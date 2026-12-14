const X_URL = "https://x.com/";
const X_HOME_URL = "https://x.com/home";
const X_LOGIN_URL = "https://x.com/i/flow/login";
const X_COMPOSE_URL = "https://x.com/compose/post";
const MAX_X_POST_CHARS = 280;

const RESERVED_X_PATHS = new Set([
  "account",
  "accounts",
  "bookmarks",
  "compose",
  "explore",
  "hashtag",
  "home",
  "i",
  "intent",
  "jobs",
  "lists",
  "login",
  "logout",
  "messages",
  "notifications",
  "privacy",
  "search",
  "settings",
  "share",
  "signup",
  "tos",
]);

const RESERVED_DM_SEGMENTS = new Set(["compose", "settings", "requests", "media"]);

const QUERY_STOP_WORDS = new Set([
  "dan",
  "di",
  "ke",
  "dari",
  "yang",
  "yg",
  "untuk",
  "buat",
  "the",
  "and",
  "for",
  "with",
  "ini",
  "itu",
]);

const BUYER_INTENT_RULES = [
  { keyword: "wtb", pattern: /\bwtb\b/i, weight: 25 },
  { keyword: "want to buy", pattern: /\bwant\s+to\s+buy\b/i, weight: 25 },
  { keyword: "looking for", pattern: /\blooking\s+for\b/i, weight: 20 },
  { keyword: "ada yang jual", pattern: /\bada(?:kah)?\s+(?:yang|yg)\s+jual\b/i, weight: 25 },
  { keyword: "info yang jual", pattern: /\binfo\s+(?:yang|yg)\s+jual\b/i, weight: 25 },
  { keyword: "mau beli", pattern: /\b(?:mau|ingin|pengen)\s+beli\b/i, weight: 20 },
  { keyword: "cari", pattern: /\b(?:mencari|nyari|cari)\b/i, weight: 20 },
  { keyword: "butuh", pattern: /\bbutuh\b/i, weight: 20 },
  { keyword: "rekomendasi", pattern: /\brekomendasi\b/i, weight: 15 },
  { keyword: "rekomen", pattern: /\brekomen\b/i, weight: 15 },
  { keyword: "recommend", pattern: /\brecommend(?:ation)?\b/i, weight: 15 },
  { keyword: "harga", pattern: /\bharga\b/i, weight: 12 },
  { keyword: "budget", pattern: /\bbudget\b/i, weight: 12 },
  { keyword: "jual", pattern: /\bjual\b/i, weight: 10 },
  { keyword: "cod", pattern: /\bcod\b/i, weight: 10 },
  { keyword: "bekas", pattern: /\bbekas\b/i, weight: 10 },
  { keyword: "second", pattern: /\b(?:second|seken)\b/i, weight: 10 },
  { keyword: "ready", pattern: /\bready\b/i, weight: 8 },
];

const NEGATED_BUYER_PATTERN =
  /\b(?:bukan|tidak|tak|gak|ga|nggak|enggak)\s+(?:sedang\s+|lagi\s+|mau\s+|ingin\s+)?(?:cari|nyari|mencari|butuh|beli)\b/i;

/**
 * @param {string} code
 * @param {string} [message]
 */
function createCodedError(code, message = code) {
  const error = /** @type {Error & {code?: string}} */ (new Error(message));
  error.code = code;
  return error;
}

function isXHost(hostname) {
  return /(^|\.)(x|twitter)\.com$/i.test(String(hostname || ""));
}

function isXUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    if (url.protocol !== "https:") return false;
    return isXHost(url.hostname);
  } catch (_error) {
    return false;
  }
}

function isXChallengeUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    if (!isXHost(url.hostname)) return false;
    return /(?:^|\/)(?:account\/access|i\/flow\/verify|i\/flow\/challenge)(?:\/|$)/i.test(
      url.pathname,
    );
  } catch (_error) {
    return false;
  }
}

function isXLoginUrl(raw) {
  try {
    const url = new URL(String(raw || ""));
    if (!isXHost(url.hostname)) return false;
    return /(?:^|\/)(?:login|i\/flow\/login|i\/jf\/onboarding|account\/access|i\/flow\/consent)(?:\/|$)/i.test(
      url.pathname,
    );
  } catch (_error) {
    return false;
  }
}

function normalizeXUsername(raw) {
  return String(raw || "")
    .trim()
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
}

function isValidXUsername(raw) {
  return /^[a-z0-9_]{1,15}$/i.test(normalizeXUsername(raw));
}

function normalizeXPostUrl(raw) {
  try {
    const value = String(raw || "").trim();
    if (!value) return null;
    const url = new URL(value, X_URL);
    if (!isXUrl(url.toString())) return null;
    const match = url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)\/?$/i);
    if (!match) return null;
    const user = match[1].toLowerCase();
    const id = match[2];
    if (RESERVED_X_PATHS.has(user) || id.length > 25) return null;
    return `https://x.com/${user}/status/${id}`;
  } catch (_error) {
    return null;
  }
}

function normalizeXThreadUrl(raw) {
  try {
    const value = String(raw || "").trim();
    if (!value) return null;
    const url = new URL(value, X_URL);
    if (!isXUrl(url.toString())) return null;
    const match = url.pathname.match(/^\/messages\/([A-Za-z0-9_-]{3,80})\/?$/);
    if (!match) return null;
    const conversationId = match[1];
    if (RESERVED_DM_SEGMENTS.has(conversationId.toLowerCase())) return null;
    return `https://x.com/messages/${conversationId}`;
  } catch (_error) {
    return null;
  }
}

function escapeRegExp(value) {
  return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Pure buyer intent scorer for Indonesian and English X search results.
 * @param {string} text
 * @param {string} [query]
 */
function scoreXBuyerIntent(text, query = "") {
  const normalizedText = String(text || "")
    .toLowerCase()
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalizedText) return { buyerScore: 0, matchedKeywords: [] };

  const matched = [];
  const seen = new Set();
  const addKeyword = (keyword) => {
    const key = String(keyword || "").toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    matched.push(key);
  };

  let score = 0;
  const negated = NEGATED_BUYER_PATTERN.test(normalizedText);
  for (const rule of BUYER_INTENT_RULES) {
    if (!rule.pattern.test(normalizedText)) continue;
    if (negated && (rule.keyword === "cari" || rule.keyword === "butuh")) continue;
    score += rule.weight;
    addKeyword(rule.keyword);
  }

  const queryTokens = [
    ...new Set(
      (
        String(query || "")
          .toLowerCase()
          .normalize("NFKC")
          .match(/[a-z0-9]+/g) || []
      ).filter((token) => token.length >= 2 && !QUERY_STOP_WORDS.has(token)),
    ),
  ];

  for (const token of queryTokens) {
    const wordPattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(token)}(?=$|[^a-z0-9])`, "i");
    if (wordPattern.test(normalizedText)) {
      score += 12;
      addKeyword(token);
    }
  }

  return {
    buyerScore: Math.min(100, Math.max(0, score)),
    matchedKeywords: matched,
  };
}

module.exports = {
  MAX_X_POST_CHARS,
  RESERVED_DM_SEGMENTS,
  RESERVED_X_PATHS,
  X_COMPOSE_URL,
  X_HOME_URL,
  X_LOGIN_URL,
  X_URL,
  createCodedError,
  isValidXUsername,
  isXChallengeUrl,
  isXLoginUrl,
  isXUrl,
  normalizeXPostUrl,
  normalizeXThreadUrl,
  normalizeXUsername,
  scoreXBuyerIntent,
};
