const AIChatService = require("./aiChatService");
const { CHAT_JSON_SYSTEM_PROMPT, buildChatPrompt } = require("./aiPrompts");
const { HARNESS_ENGINES, generateHarnessReply } = require("./chatHarnessRunner");

const ENGINES = new Set(["api", ...HARNESS_ENGINES]);
const MAX_REPLY_CHARS = 300;
const MAX_REPLY_WORDS = 20;

function createError(message, code) {
  /** @type {Error & { code?: string }} */
  const error = new Error(message);
  error.code = code;
  return error;
}

function normalizeEngine(value) {
  const engine = String(value || "api")
    .trim()
    .toLowerCase();
  if (!ENGINES.has(engine)) {
    throw createError(`Engine balas chat tidak dikenal: ${engine}`, "INVALID_ENGINE");
  }
  return engine;
}

function normalizeReply(value) {
  if (typeof value !== "string") return null;
  const reply = value.replace(/\r\n/g, "\n").trim();
  if (!reply || reply.length > MAX_REPLY_CHARS) return null;
  const words = reply.split(/\s+/).filter(Boolean).length;
  if (words > MAX_REPLY_WORDS) return null;
  return reply;
}

async function generateReply({
  buyerMessage = undefined,
  listingContext = {},
  history = [],
  engine = "api",
  username = "",
  followup = false,
} = {}) {
  const selected = normalizeEngine(engine);
  const message = String(buyerMessage || "").trim();
  if (!message) throw createError("Pesan pembeli kosong.", "MISSING_MESSAGE");

  if (selected === "api") {
    const reply = await AIChatService.generateReply(message, listingContext, history, {
      username,
      followup,
    });
    const clean = normalizeReply(reply);
    if (!clean) throw createError("AI API tidak menghasilkan balasan yang valid.", "AI_API_FAILED");
    return { reply: clean, engine: selected };
  }

  const prompt = [
    CHAT_JSON_SYSTEM_PROMPT,
    "",
    buildChatPrompt(message, listingContext, history, "", followup, "json"),
  ].join("\n");
  const raw = await generateHarnessReply({ engine: selected, prompt });
  const clean = normalizeReply(raw);
  if (!clean) throw createError("Harness tidak menghasilkan balasan yang valid.", "INVALID_REPLY");
  return { reply: clean, engine: selected };
}

module.exports = {
  ENGINES,
  MAX_REPLY_CHARS,
  MAX_REPLY_WORDS,
  generateReply,
  normalizeEngine,
  normalizeReply,
};
