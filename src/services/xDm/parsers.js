const crypto = require("node:crypto");
const {
  createCodedError,
  isValidXUsername,
  normalizeXThreadUrl,
  normalizeXUsername,
} = require("../x/urls");

const MAX_MESSAGE_CHARS = 1000;
const X_DM_BASE_URL = "https://x.com/messages";
const X_DM_REQUESTS_URL = `${X_DM_BASE_URL}/requests`;

function logInfo(log, message) {
  if (log && typeof log.info === "function") log.info(message);
}

/**
 * Strictly fail-closed DM message direction classifier.
 * Only explicit horizontal alignment evidence verifies direction.
 * @param {{justify?: string, text?: string} | null | undefined} raw
 */
function classifyXDmMessage(raw) {
  // Media-only rows carry no text evidence; alignment alone must not
  // verify them as incoming/outgoing text messages.
  if (raw?.text === "[media]") return { isOutgoing: null, directionVerified: false };
  if (raw?.justify === "flex-end") return { isOutgoing: true, directionVerified: true };
  if (raw?.justify === "flex-start") return { isOutgoing: false, directionVerified: true };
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
  const messages = (rows || []).map((row) => {
    const { isOutgoing, directionVerified } = classifyXDmMessage(row);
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
  });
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

module.exports = {
  MAX_MESSAGE_CHARS,
  X_DM_BASE_URL,
  X_DM_REQUESTS_URL,
  buildMessageId,
  classifyXDmMessage,
  createCodedError,
  isValidXUsername,
  logInfo,
  mapMessageRows,
  normalizeXThreadUrl,
  normalizeXUsername,
  sameMessageTail,
};
