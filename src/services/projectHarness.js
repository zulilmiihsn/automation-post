const fsp = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const {
  buildHarnessEnv,
  buildOpenCodeArgs,
  parseOpenCodeOutput,
  resolveEngineBinary,
  runProcess,
} = require("./chatHarnessRunner");

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_INSTRUCTION_CHARS = 4000;
const PRIVATE_TOP_LEVEL = new Set(["data", "profiles", "assets", "node_modules"]);

function createError(message, code = "PROJECT_HARNESS_ERROR") {
  /** @type {Error & { code?: string, project?: any }} */
  const error = new Error(message);
  error.code = code;
  return error;
}

async function runGit(args, cwd, timeoutMs = 30_000) {
  const result = await runProcess({
    command: "git",
    args,
    cwd,
    env: buildHarnessEnv(),
    timeoutMs,
  });
  if (result.code !== 0) {
    const detail = String(result.stderr || result.stdout || "")
      .trim()
      .slice(-400);
    throw createError(
      `Git gagal (exit ${result.code}).${detail ? ` ${detail}` : ""}`,
      "GIT_FAILED",
    );
  }
  return result.stdout.trim();
}

function buildFullAccessConfig() {
  return {
    $schema: "https://opencode.ai/config.json",
    plugins: [],
    mcp: { servers: {} },
    permissions: [
      { action: "*", resource: "*", effect: "allow" },
      { action: "read", resource: "*.env", effect: "deny" },
      { action: "read", resource: "*.env.*", effect: "deny" },
      { action: "read", resource: "*.env.example", effect: "allow" },
      { action: "edit", resource: "*.env", effect: "deny" },
      { action: "edit", resource: "*.env.*", effect: "deny" },
      { action: "edit", resource: "*.env.example", effect: "allow" },
      { action: "external_directory", resource: "*", effect: "deny" },
    ],
  };
}

function isPrivatePath(relative) {
  const normalized = String(relative || "")
    .split(String.fromCharCode(92))
    .join("/");
  if (!normalized) return false;
  const segments = normalized.split("/").filter(Boolean);
  if (!segments.length || segments.some((segment) => segment === "..")) return true;
  if (PRIVATE_TOP_LEVEL.has(segments[0])) return true;
  return segments.some(
    (segment) => segment === ".env" || (segment.startsWith(".env.") && segment !== ".env.example"),
  );
}

function parseStatusFiles(status) {
  const files = [];
  for (const rawLine of String(status || "").split("\n")) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line.trim()) continue;
    let file = line.slice(3).trim();
    if (file.includes(" -> ")) file = file.split(" -> ").pop().trim();
    if (file.startsWith('"') && file.endsWith('"')) file = file.slice(1, -1);
    if (file) files.push(file);
  }
  return files;
}

function buildProjectPrompt({ instruction, worktreePath }) {
  const task = String(instruction || "")
    .trim()
    .slice(0, MAX_INSTRUCTION_CHARS);
  return `Kamu coding agent yang bekerja di git worktree terisolasi.
WORKTREE: ${worktreePath}

TUGAS PENGGUNA:
${task}

ATURAN
- Bekerja hanya di worktree ini.
- Jangan mengakses folder project utama, .env, profiles, data, atau assets.
- Kamu boleh membaca, mengedit, menjalankan shell, test, dan build di worktree.
- Jangan commit; biarkan perubahan untuk direview.
- Setelah selesai, ringkas file yang berubah dan hasil test.`;
}

async function removePrivatePaths(worktreePath) {
  const tracked = await runGit(["ls-files", "-z"], worktreePath);
  for (const relative of tracked.split("\0")) {
    if (!relative || !isPrivatePath(relative)) continue;
    await fsp.rm(path.join(worktreePath, relative), { recursive: true, force: true });
  }
  for (const dir of PRIVATE_TOP_LEVEL) {
    await fsp.rm(path.join(worktreePath, dir), { recursive: true, force: true });
  }
}

async function removeDeletedWorkingFiles(repoRoot, worktreePath) {
  const deleted = await runGit(["diff", "--name-only", "--diff-filter=D", "HEAD"], repoRoot).catch(
    () => "",
  );
  const root = path.resolve(worktreePath);
  for (const relative of deleted
    .split("\n")
    .map((file) => file.trim())
    .filter(Boolean)) {
    const target = path.resolve(root, relative);
    if (target === root || !target.startsWith(`${root}${path.sep}`)) continue;
    await fsp.rm(target, { recursive: true, force: true });
  }
}

async function copyWorkingTree(repoRoot, worktreePath) {
  const listed = await runGit(
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    repoRoot,
  );
  const root = path.resolve(worktreePath);
  for (const relative of listed.split("\0")) {
    if (!relative || isPrivatePath(relative)) continue;
    const source = path.resolve(repoRoot, relative);
    const target = path.resolve(root, relative);
    if (target !== root && !target.startsWith(`${root}${path.sep}`)) continue;
    let stat;
    try {
      stat = await fsp.stat(source);
    } catch (_err) {
      continue;
    }
    if (!stat.isFile()) continue;
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.copyFile(source, target);
  }
}

async function cleanupProjectWorktree(prepared) {
  if (!prepared?.worktreePath) return;
  try {
    await runGit(["worktree", "remove", "--force", prepared.worktreePath], prepared.repoRoot);
  } catch (_err) {
    // The worktree may already be gone; still remove the temp parent.
  }
  try {
    await fsp.rm(prepared.tmpRoot, {
      recursive: true,
      force: true,
      maxRetries: 8,
      retryDelay: 250,
    });
  } catch (_err) {
    await new Promise((resolve) => setTimeout(resolve, 500));
    await fsp.rm(prepared.tmpRoot, { recursive: true, force: true }).catch(() => {});
  }
}

async function prepareProjectWorktree({ baseDir = process.cwd(), label = "project" } = {}) {
  const repoRoot = await runGit(["rev-parse", "--show-toplevel"], baseDir);
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), `automation-post-${label}-`));
  const worktreePath = path.join(tmpRoot, "worktree");
  const prepared = { repoRoot, tmpRoot, worktreePath, baseline: "" };

  try {
    await runGit(["worktree", "add", "--detach", worktreePath, "HEAD"], repoRoot);
    // Never leave tracked secrets/data in the worktree, even if they slipped into HEAD.
    await removePrivatePaths(worktreePath);
    // Include current uncommitted work without copying ignored secrets/data.
    await copyWorkingTree(repoRoot, worktreePath);
    await removeDeletedWorkingFiles(repoRoot, worktreePath);
    await runGit(["add", "-A"], worktreePath);
    await runGit(
      [
        "-c",
        "user.name=Project Harness",
        "-c",
        "user.email=harness@local",
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--no-verify",
        "--allow-empty",
        "-m",
        "harness baseline",
      ],
      worktreePath,
    );
    prepared.baseline = await runGit(["rev-parse", "HEAD"], worktreePath);
    return prepared;
  } catch (err) {
    await cleanupProjectWorktree(prepared);
    throw err;
  }
}

async function runProjectHarness({
  engine = "opencode",
  model = "",
  instruction = undefined,
  baseDir = process.cwd(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (engine !== "opencode") {
    throw createError(
      "Worktree-full saat ini hanya mendukung engine OpenCode.",
      "UNSUPPORTED_ENGINE",
    );
  }
  const task = String(instruction || "").trim();
  if (!task) throw createError("Instruksi project kosong.", "MISSING_INSTRUCTION");

  const prepared = await prepareProjectWorktree({ baseDir, label: "worktree" });
  const configPath = path.join(prepared.tmpRoot, "opencode.json");
  const prompt = buildProjectPrompt({ instruction: task, worktreePath: prepared.worktreePath });
  const selectedModel =
    model || process.env.CHAT_OPENCODE_MODEL || "opencode/deepseek-v4.1-flash-free";

  try {
    await fsp.writeFile(configPath, JSON.stringify(buildFullAccessConfig(), null, 2), "utf8");
    const result = await runProcess({
      command: resolveEngineBinary("opencode"),
      args: buildOpenCodeArgs({
        model: selectedModel,
        prompt,
        standalone: true,
        auto: true,
      }),
      cwd: prepared.worktreePath,
      env: buildHarnessEnv({
        OPENCODE_CONFIG: configPath,
        OPENCODE_DISABLE_AUTOUPDATE: "1",
      }),
      timeoutMs,
    });
    if (result.code !== 0) {
      const detail = String(result.stderr || result.stdout || "")
        .trim()
        .slice(-800);
      const error = createError(
        `OpenCode gagal (exit ${result.code}).${detail ? ` ${detail}` : ""}`,
        "PROJECT_HARNESS_EXIT",
      );
      error.project = prepared;
      throw error;
    }

    let output = "";
    try {
      output = parseOpenCodeOutput(result.stdout);
    } catch (_err) {
      output = String(result.stdout || "").trim();
    }
    const status = await runGit(["status", "--porcelain"], prepared.worktreePath).catch(() => "");
    const diffStat = await runGit(
      ["diff", "--stat", prepared.baseline],
      prepared.worktreePath,
    ).catch(() => "");
    const changed = await runGit(
      ["diff", "--name-only", prepared.baseline],
      prepared.worktreePath,
    ).catch(() => "");
    const changedFiles = [
      ...new Set([
        ...changed
          .split("\n")
          .map((file) => file.trim())
          .filter(Boolean),
        ...parseStatusFiles(status),
      ]),
    ].sort();

    return {
      engine,
      model: selectedModel,
      output,
      exitCode: result.code,
      stderr: String(result.stderr || "").slice(-1200),
      worktreePath: prepared.worktreePath,
      baseline: prepared.baseline,
      status,
      diffStat,
      changedFiles,
      project: prepared,
    };
  } catch (err) {
    if (!err.project) err.project = prepared;
    throw err;
  }
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  MAX_INSTRUCTION_CHARS,
  buildFullAccessConfig,
  buildProjectPrompt,
  cleanupProjectWorktree,
  copyWorkingTree,
  isPrivatePath,
  parseStatusFiles,
  prepareProjectWorktree,
  removePrivatePaths,
  runProjectHarness,
};
