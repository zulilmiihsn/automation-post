const { getAIConfig } = require("./aiProvider");
const { requestAICompletion, resolveTimeout } = require("./aiClient");
const { CHAT_AGENT_SYSTEM_PROMPT, buildChatAgentPrompt } = require("./aiPrompts");
const { HARNESS_ENGINES, generateHarnessJson } = require("./chatHarnessRunner");

const PLANNER_ENGINES = Object.freeze(["api", ...HARNESS_ENGINES]);
const ACTIONS = new Set(["read_threads", "list_unanswered", "draft_replies"]);
const MAX_STEPS = 3;
const MAX_THREADS_PER_ACCOUNT = 30;
const PLAN_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    summary: { type: "string" },
    steps: {
      type: "array",
      maxItems: MAX_STEPS,
      items: {
        type: "object",
        properties: {
          action: { type: "string", enum: [...ACTIONS] },
          accountIds: { type: "array", items: { type: "string" } },
          limitPerAccount: { type: "integer" },
        },
        required: ["action", "accountIds"],
        additionalProperties: false,
      },
    },
  },
  required: ["summary", "steps"],
  additionalProperties: false,
});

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
  if (!PLANNER_ENGINES.includes(engine)) {
    throw createError(`Engine planner tidak dikenal: ${engine}`, "INVALID_ENGINE");
  }
  return engine;
}

function clampLimit(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return MAX_THREADS_PER_ACCOUNT;
  return Math.min(Math.max(Math.trunc(number), 1), MAX_THREADS_PER_ACCOUNT);
}

function parseJsonText(value) {
  const text = String(value || "")
    .trim()
    .replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, "$1")
    .trim();
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch (_err) {
    // Fall back to the first complete object below.
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed = JSON.parse(text.slice(start, end + 1));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch (_err) {
      // Invalid planner JSON.
    }
  }
  throw createError("Planner tidak mengembalikan JSON yang valid.", "INVALID_PLAN");
}

function normalizePlan(value, accounts) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw createError("Rencana agent tidak valid.", "INVALID_PLAN");
  }
  const accountMap = new Map(accounts.map((account) => [String(account.id), account]));
  const summary = typeof value.summary === "string" ? value.summary.trim().slice(0, 500) : "";
  if (!Array.isArray(value.steps)) {
    throw createError("Rencana agent tidak punya steps.", "INVALID_PLAN");
  }

  const steps = [];
  for (const raw of value.steps.slice(0, MAX_STEPS)) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw createError("Langkah rencana tidak valid.", "INVALID_PLAN");
    }
    const action = String(raw.action || "").trim();
    if (!ACTIONS.has(action)) {
      throw createError(`Aksi planner tidak didukung: ${action || "(kosong)"}.`, "INVALID_PLAN");
    }
    const accountIds = [
      ...new Set(
        (Array.isArray(raw.accountIds) ? raw.accountIds : [])
          .map((id) => String(id || "").trim())
          .filter(Boolean),
      ),
    ];
    if (accountIds.length === 0) {
      throw createError("Rencana agent tidak menyebut akun.", "INVALID_PLAN");
    }
    const unknown = accountIds.filter((id) => !accountMap.has(id));
    if (unknown.length > 0) {
      throw createError(
        `Akun tidak dikenal di rencana: ${unknown.join(", ")}.`,
        "INVALID_PLAN_ACCOUNT",
      );
    }
    steps.push({
      action,
      accountIds,
      limitPerAccount: clampLimit(raw.limitPerAccount),
    });
  }

  if (steps.length === 0 && !summary) {
    throw createError("Planner tidak menghasilkan langkah yang bisa dijalankan.", "INVALID_PLAN");
  }

  return { summary, steps };
}

async function planChatAgent({ instruction = undefined, accounts = [], engine = "api" } = {}) {
  const text = String(instruction || "").trim();
  if (!text) throw createError("Instruksi agent kosong.", "MISSING_INSTRUCTION");
  const selected = normalizeEngine(engine);
  const safeAccounts = accounts
    .filter((account) => account && account.id != null)
    .slice(0, 20)
    .map((account) => ({
      id: String(account.id),
      name: String(account.fbName || account.name || account.id).slice(0, 80),
    }));
  if (safeAccounts.length === 0) {
    throw createError("Tidak ada akun aktif untuk dijalankan.", "NO_ACCOUNTS");
  }

  const prompt = buildChatAgentPrompt({ instruction: text, accounts: safeAccounts });
  let raw;
  if (selected === "api") {
    const aiConfig = getAIConfig("light");
    const content = await requestAICompletion(
      aiConfig,
      {
        messages: [
          { role: "system", content: CHAT_AGENT_SYSTEM_PROMPT },
          { role: "user", content: prompt },
        ],
        temperature: 0.1,
        max_tokens: 700,
      },
      {
        timeoutMs: resolveTimeout(process.env.CHAT_AGENT_TIMEOUT_MS, 20_000),
      },
    );
    raw = parseJsonText(content);
  } else {
    raw = await generateHarnessJson({
      engine: selected,
      prompt: `${CHAT_AGENT_SYSTEM_PROMPT}\n\n${prompt}`,
      schema: PLAN_SCHEMA,
    });
  }

  return normalizePlan(raw, safeAccounts);
}

module.exports = {
  ACTIONS,
  MAX_THREADS_PER_ACCOUNT,
  PLANNER_ENGINES,
  PLAN_SCHEMA,
  normalizeEngine,
  normalizePlan,
  parseJsonText,
  planChatAgent,
};
