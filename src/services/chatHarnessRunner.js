const { spawn } = require("node:child_process");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const Logger = require("../utils/logger");

const HARNESS_ENGINES = Object.freeze(["opencode", "claude", "codex"]);
const DEFAULT_TIMEOUT_MS = 45_000;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const REPLY_SCHEMA = Object.freeze({
  type: "object",
  properties: {
    reply: { type: "string", description: "Short Indonesian Marketplace reply." },
  },
  required: ["reply"],
  additionalProperties: false,
});

const logger = new Logger("CHAT-HARNESS");

function createError(message, code = "HARNESS_ERROR") {
  /** @type {Error & { code?: string }} */
  const error = new Error(message);
  error.code = code;
  return error;
}

function resolveTimeout() {
  const value = Number(process.env.CHAT_HARNESS_TIMEOUT_MS);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(Math.max(value, 5000), 120000);
}

function buildHarnessEnv(extra = {}) {
  const allowed = [
    "PATH",
    "Path",
    "SystemRoot",
    "WINDIR",
    "TEMP",
    "TMP",
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "PROGRAMDATA",
    "ComSpec",
    "PATHEXT",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "CLAUDE_CONFIG_DIR",
    "CODEX_HOME",
  ];
  const env = {};
  for (const key of allowed) {
    if (process.env[key]) env[key] = process.env[key];
  }
  return { ...env, ...extra };
}

function resolveEngineBinary(engine) {
  const override = process.env[`CHAT_${engine.toUpperCase()}_BIN`];
  if (override) return override;

  // npm installs a .ps1/.cmd shim on Windows. Use the real executable so
  // spawn can run it without a shell.
  if (engine === "opencode" && process.platform === "win32" && process.env.APPDATA) {
    const candidate = path.join(
      process.env.APPDATA,
      "npm",
      "node_modules",
      "@opencode",
      "cli",
      "bin",
      "opencode.exe",
    );
    if (fs.existsSync(candidate)) return candidate;
  }

  return engine;
}

function buildOpenCodeArgs({ model = "", prompt = "", standalone = false, auto = false } = {}) {
  const args = ["run", "--format", "json"];
  if (standalone) args.push("--standalone");
  if (auto) args.push("--auto");
  if (model) args.push("--model", model);
  args.push(prompt);
  return args;
}

/**
 * @param {{ model?: string, schema?: Record<string, any> }} [options]
 */
function buildClaudeArgs({ model = "", schema = REPLY_SCHEMA } = {}) {
  const args = [
    "-p",
    "--output-format",
    "json",
    "--json-schema",
    JSON.stringify(schema),
    "--permission-mode",
    "dontAsk",
    "--tools",
    "",
    "--max-turns",
    "1",
    "--no-session-persistence",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--safe-mode",
  ];
  if (model) args.push("--model", model);
  return args;
}

function buildCodexArgs({ model, schemaPath, outputPath, decisionOnly = false }) {
  const args = [
    "exec",
    "--sandbox",
    "read-only",
    "--skip-git-repo-check",
    "--json",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "--output-schema",
    schemaPath,
    "-o",
    outputPath,
  ];
  if (decisionOnly) {
    for (const feature of [
      "shell_tool",
      "unified_exec",
      "apps",
      "browser_use",
      "browser_use_external",
      "browser_use_full_cdp_access",
      "computer_use",
      "in_app_browser",
      "multi_agent",
      "code_mode_host",
      "skill_search",
      "plugins",
      "hooks",
      "memories",
      "unbounded_connection_retries",
    ])
      args.push("--disable", feature);
    args.push(
      "--enable",
      "skip_host_skill_discovery",
      "--config",
      'web_search="disabled"',
      "--config",
      'approval_policy="never"',
    );
  }
  if (model) args.push("--model", model);
  args.push("-");
  return args;
}

function stripCodeFence(value) {
  const text = String(value || "").trim();
  const match = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return match ? match[1].trim() : text;
}

function extractReply(value, depth = 0) {
  if (depth > 4) return null;
  if (typeof value === "string") {
    const clean = stripCodeFence(value);
    if (!clean) return null;
    if (clean.startsWith("{") || clean.startsWith("[")) {
      try {
        const parsed = JSON.parse(clean);
        const nested = extractReply(parsed, depth + 1);
        if (nested) return nested;
      } catch (_err) {
        // Not JSON; return the text below.
      }
    }
    return clean;
  }
  if (!value || typeof value !== "object") return null;
  if (typeof value.reply === "string") return value.reply.trim();
  if (value.structured_output) {
    const nested = extractReply(value.structured_output, depth + 1);
    if (nested) return nested;
  }
  if (typeof value.result === "string") {
    const nested = extractReply(value.result, depth + 1);
    if (nested) return nested;
  }
  return null;
}

function latestOpenCodeText(stdout) {
  let lastText = "";
  let lastError = "";
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let event;
    try {
      event = JSON.parse(trimmed);
    } catch (_err) {
      lastText = trimmed;
      continue;
    }
    if (event.type === "error") {
      lastError = event.error?.message || event.message || "OpenCode error";
      continue;
    }
    const text =
      typeof event.part?.text === "string"
        ? event.part.text
        : event.type === "text"
          ? event.text
          : "";
    if (typeof text === "string" && text.trim()) lastText = text;
  }
  if (!lastText) {
    throw createError(lastError || "OpenCode tidak mengembalikan balasan.", "HARNESS_EMPTY");
  }
  return lastText;
}

function parseJsonObject(value) {
  if (value && typeof value === "object" && !Array.isArray(value)) return value;
  if (typeof value !== "string") return null;
  const clean = stripCodeFence(value);
  try {
    const parsed = JSON.parse(clean);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch (_err) {
    // Not a JSON object.
  }
  return null;
}

function parseOpenCodeJson(stdout) {
  const parsed = parseJsonObject(latestOpenCodeText(stdout));
  if (!parsed) throw createError("OpenCode mengembalikan teks, bukan JSON.", "HARNESS_PARSE");
  return parsed;
}

function parseOpenCodeOutput(stdout) {
  const text = latestOpenCodeText(stdout);
  return extractReply(text) || text.trim();
}

function parseClaudeJson(stdout) {
  let payload;
  try {
    payload = JSON.parse(String(stdout || ""));
  } catch (_err) {
    const fallback = parseJsonObject(stdout);
    if (fallback) return fallback;
    throw createError("Output Claude bukan JSON yang valid.", "HARNESS_PARSE");
  }
  if (payload?.is_error) {
    const detail = payload.result || payload.error || "Claude error";
    throw createError(String(detail).slice(0, 400), "HARNESS_FAILED");
  }
  const structured = parseJsonObject(payload?.structured_output);
  if (structured) return structured;
  const result = parseJsonObject(payload?.result);
  if (result) return result;
  const direct = parseJsonObject(payload);
  if (direct) return direct;
  throw createError("Claude tidak mengembalikan objek JSON.", "HARNESS_PARSE");
}

function parseClaudeOutput(stdout) {
  let payload;
  try {
    payload = parseClaudeJson(stdout);
  } catch (err) {
    if (err.code === "HARNESS_PARSE") {
      const fallback = extractReply(stdout);
      if (fallback) return fallback;
    }
    throw err;
  }
  const reply = extractReply(payload);
  if (!reply) throw createError("Claude tidak mengembalikan field reply.", "HARNESS_EMPTY");
  return reply;
}

function lastCodexText(stdout) {
  let lastText = "";
  let lastError = "";
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let event;
    try {
      event = JSON.parse(trimmed);
    } catch (_err) {
      continue;
    }
    if (event.type === "error") {
      lastError = event.message || event.error?.message || "Codex error";
      continue;
    }
    if (event.type === "turn.failed") {
      lastError = event.error?.message || "Codex turn failed";
      continue;
    }
    if (event.type === "item.completed" && event.item?.type === "agent_message") {
      if (typeof event.item.text === "string" && event.item.text.trim()) {
        lastText = event.item.text;
      }
    }
  }
  return { lastText, lastError };
}

function parseCodexJson({ stdout, outputPath }) {
  if (outputPath && fs.existsSync(outputPath)) {
    const fileText = fs.readFileSync(outputPath, "utf8").trim();
    const parsed = parseJsonObject(fileText);
    if (parsed) return parsed;
  }

  const { lastText, lastError } = lastCodexText(stdout);
  if (!lastText) {
    throw createError(lastError || "Codex tidak mengembalikan balasan.", "HARNESS_EMPTY");
  }
  const parsed = parseJsonObject(lastText);
  if (!parsed) throw createError("Codex mengembalikan teks, bukan JSON.", "HARNESS_PARSE");
  return parsed;
}

function parseCodexOutput({ stdout, outputPath }) {
  let payload;
  try {
    payload = parseCodexJson({ stdout, outputPath });
  } catch (err) {
    if (err.code !== "HARNESS_PARSE") throw err;
    if (outputPath && fs.existsSync(outputPath)) {
      const fileText = fs.readFileSync(outputPath, "utf8").trim();
      const reply = extractReply(fileText);
      if (reply) return reply;
    }
    const { lastText } = lastCodexText(stdout);
    const reply = extractReply(lastText);
    if (reply) return reply;
    throw err;
  }
  const reply = extractReply(payload);
  if (!reply) throw createError("Codex tidak mengembalikan field reply.", "HARNESS_EMPTY");
  return reply;
}

function killProcessTree(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === "win32" && child.pid) {
      const killer = spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "ignore",
      });
      killer.on("error", () => {});
      killer.unref();
      return;
    }
    child.kill("SIGKILL");
  } catch (_err) {
    try {
      child.kill();
    } catch (_ignored) {}
  }
}

function runProcess({ command, args, cwd, input = undefined, env, timeoutMs = resolveTimeout() }) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        windowsHide: true,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch (err) {
      reject(createError(`Gagal menjalankan ${command}: ${err.message}`, "HARNESS_SPAWN"));
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    let timer;

    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn(value);
    };

    timer = setTimeout(() => {
      killProcessTree(child);
      finish(reject, createError(`Harness timeout setelah ${timeoutMs} ms.`, "HARNESS_TIMEOUT"));
    }, timeoutMs);

    child.on("error", (err) => {
      finish(reject, createError(`Gagal menjalankan ${command}: ${err.message}`, "HARNESS_SPAWN"));
    });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
      if (Buffer.byteLength(stdout) > MAX_OUTPUT_BYTES) {
        killProcessTree(child);
        finish(reject, createError("Output harness terlalu besar.", "HARNESS_OUTPUT_LIMIT"));
      }
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
      if (Buffer.byteLength(stderr) > MAX_OUTPUT_BYTES) stderr = stderr.slice(-MAX_OUTPUT_BYTES);
    });
    child.on("close", (code, signal) => {
      finish(resolve, { code, signal, stdout, stderr });
    });
    child.stdin.on("error", () => {});
    try {
      child.stdin.end(input == null ? "" : String(input));
    } catch (_err) {
      // The child may already have closed stdin.
    }
  });
}

function commandFailure(engine, result) {
  const detail = String(result.stderr || result.stdout || "")
    .trim()
    .slice(-400);
  return createError(
    `${engine} gagal (exit ${result.code}).${detail ? ` ${detail}` : ""}`,
    "HARNESS_EXIT",
  );
}

/**
 * @param {{ engine?: string, prompt?: string, schema?: Record<string, any>, decisionOnly?: boolean }} [options]
 */
async function generateHarnessJson({
  engine = "",
  prompt = "",
  schema = REPLY_SCHEMA,
  decisionOnly = false,
} = {}) {
  if (!HARNESS_ENGINES.includes(engine)) {
    throw createError(`Engine harness tidak dikenal: ${engine}`, "INVALID_ENGINE");
  }
  if (typeof prompt !== "string" || !prompt.trim()) {
    throw createError("Prompt harness kosong.", "MISSING_PROMPT");
  }
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) {
    throw createError("Skema harness tidak valid.", "INVALID_SCHEMA");
  }

  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), "automation-post-chat-"));
  const started = Date.now();
  try {
    let payload;
    if (engine === "opencode") {
      const model = process.env.CHAT_OPENCODE_MODEL || "opencode/deepseek-v4.1-flash-free";
      const configPath = path.join(workDir, "opencode.json");
      await fsp.writeFile(
        configPath,
        JSON.stringify({
          $schema: "https://opencode.ai/config.json",
          mcp: {},
          plugin: [],
        }),
        "utf8",
      );
      const result = await runProcess({
        command: resolveEngineBinary("opencode"),
        args: buildOpenCodeArgs({ model, prompt }),
        cwd: workDir,
        env: buildHarnessEnv({
          OPENCODE_CONFIG: configPath,
          OPENCODE_PERMISSION: JSON.stringify({ "*": "deny" }),
          OPENCODE_DISABLE_CLAUDE_CODE: "1",
          OPENCODE_DISABLE_CLAUDE_CODE_PROMPT: "1",
          OPENCODE_DISABLE_CLAUDE_CODE_SKILLS: "1",
          OPENCODE_DISABLE_AUTOUPDATE: "1",
        }),
      });
      if (result.code !== 0) throw commandFailure(engine, result);
      payload = parseOpenCodeJson(result.stdout);
    } else if (engine === "claude") {
      const model = process.env.CHAT_CLAUDE_MODEL || "haiku";
      const result = await runProcess({
        command: resolveEngineBinary("claude"),
        args: buildClaudeArgs({ model, schema }),
        cwd: workDir,
        input: prompt,
        env: buildHarnessEnv(),
      });
      if (result.code !== 0) throw commandFailure(engine, result);
      payload = parseClaudeJson(result.stdout);
    } else {
      const schemaPath = path.join(workDir, "schema.json");
      const outputPath = path.join(workDir, "output.json");
      await fsp.writeFile(schemaPath, JSON.stringify(schema), "utf8");
      const result = await runProcess({
        command: resolveEngineBinary("codex"),
        args: buildCodexArgs({
          model: process.env.CHAT_CODEX_MODEL || "",
          schemaPath,
          outputPath,
          decisionOnly,
        }),
        cwd: workDir,
        input: prompt,
        env: buildHarnessEnv(),
      });
      if (result.code !== 0) throw commandFailure(engine, result);
      payload = parseCodexJson({ stdout: result.stdout, outputPath });
    }

    logger.info(`JSON ${engine} dibuat dalam ${Date.now() - started} ms.`);
    return payload;
  } catch (err) {
    if (err.code) throw err;
    throw createError(`${engine} gagal: ${err.message}`, "HARNESS_ERROR");
  } finally {
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

async function generateHarnessReply({ engine, prompt }) {
  const payload = await generateHarnessJson({ engine, prompt, schema: REPLY_SCHEMA });
  const reply = extractReply(payload);
  if (!reply) throw createError("Harness tidak mengembalikan field reply.", "HARNESS_EMPTY");
  return reply;
}

module.exports = {
  HARNESS_ENGINES,
  REPLY_SCHEMA,
  buildClaudeArgs,
  buildCodexArgs,
  buildHarnessEnv,
  buildOpenCodeArgs,
  extractReply,
  generateHarnessJson,
  generateHarnessReply,
  parseClaudeJson,
  parseClaudeOutput,
  parseCodexJson,
  parseCodexOutput,
  parseOpenCodeJson,
  parseOpenCodeOutput,
  resolveEngineBinary,
  resolveTimeout,
  runProcess,
};
