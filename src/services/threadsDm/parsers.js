const crypto = require("node:crypto");

const MAX_MESSAGE_CHARS = 1000;
const THREADS_DM_BASE_URL = "https://www.threads.com/messages";
const THREADS_DM_NEW_URL = `${THREADS_DM_BASE_URL}/new`;
const THREADS_DM_REQUESTS_URL = `${THREADS_DM_BASE_URL}/requests`;

function logInfo(log, message) {
  if (log && typeof log.info === "function") log.info(message);
}

function normalizeThreadsUsername(value) {
  return String(value || "")
    .trim()
    .replace(/^@/, "")
    .trim()
    .toLowerCase();
}

function isValidThreadsDmUsername(value) {
  return /^[a-z0-9._]{1,30}$/.test(normalizeThreadsUsername(value));
}

function normalizeThreadsDmThreadUrl(value) {
  try {
    const url = new URL(String(value || ""), "https://www.threads.com");
    if (!/(^|\.)threads\.(com|net)$/i.test(url.hostname)) return null;
    const match = url.pathname.match(/^\/messages\/t\/([A-Za-z0-9_-]+)\/?$/);
    if (!match) return null;
    return `https://www.threads.com/messages/t/${match[1]}`;
  } catch (_error) {
    return null;
  }
}

const SYSTEM_NOTICE_RE = /accepted your message request\.?$/i;

/**
 * @param {{justify?: string, text?: string}} row
 */
function classifyThreadsDmMessage(row) {
  const text = String(row?.text || "").trim();
  if (SYSTEM_NOTICE_RE.test(text)) {
    return { isOutgoing: null, directionVerified: false, sys: true };
  }
  if (row?.justify === "flex-end") return { isOutgoing: true, directionVerified: true };
  if (row?.justify === "flex-start") return { isOutgoing: false, directionVerified: true };
  return { isOutgoing: null, directionVerified: false };
}

function buildMessageId(threadUrl, row, occurrence, direction) {
  return crypto
    .createHash("sha1")
    .update(`${threadUrl}\0${direction}\0${row.text}\0${occurrence}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}

function mapMessageRows(rows, effectiveUrl) {
  const occurrences = new Map();
  let verified = 0;
  const messages = (rows || [])
    .map((row) => {
      const { isOutgoing, directionVerified, sys } = classifyThreadsDmMessage(row);
      if (sys) return null;
      if (directionVerified) verified += 1;
      const direction = directionVerified ? (isOutgoing ? "out" : "in") : "unknown";
      const base = `${direction}\0${row.text}`;
      const occurrence = occurrences.get(base) || 0;
      occurrences.set(base, occurrence + 1);
      return {
        messageId: buildMessageId(effectiveUrl, row, occurrence, direction),
        text: row.text,
        isOutgoing,
        directionVerified,
      };
    })
    .filter((item) => item !== null);
  return { messages, verified };
}

function sameMessageTail(first, second) {
  if (!Array.isArray(first) || !Array.isArray(second) || first.length !== second.length) {
    return false;
  }
  if (first.length === 0) return true;
  const lastA = first[first.length - 1];
  const lastB = second[second.length - 1];
  return lastA?.text === lastB?.text && lastA?.justify === lastB?.justify;
}

function createCodedError(code, message = code) {
  const error = /** @type {Error & {code?: string}} */ (new Error(message));
  error.code = code;
  return error;
}

module.exports = {
  MAX_MESSAGE_CHARS,
  THREADS_DM_BASE_URL,
  THREADS_DM_NEW_URL,
  THREADS_DM_REQUESTS_URL,
  buildMessageId,
  classifyThreadsDmMessage,
  createCodedError,
  isValidThreadsDmUsername,
  logInfo,
  mapMessageRows,
  normalizeThreadsDmThreadUrl,
  normalizeThreadsUsername,
  sameMessageTail,
};
