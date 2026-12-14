const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const EventEmitter = require("node:events");
const Logger = require("../../utils/logger");

const stripAnsi = (str) =>
  str.replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, "");

let externalBusy = false;

function writeTitlesFile(titles) {
  const filePath = path.join(
    os.tmpdir(),
    `automation-post-sundul-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}.json`,
  );
  fs.writeFileSync(filePath, JSON.stringify(titles), { encoding: "utf8", mode: 0o600 });
  return filePath;
}

function cleanupTitlesFile(filePath) {
  if (!filePath) return;
  try {
    fs.rmSync(filePath, { force: true });
  } catch {
    // Best-effort cleanup; temp files are harmless if removal fails.
  }
}

function parseChildLog(msg) {
  let level = "info";
  let context = "SYSTEM";
  let message = msg;

  if (msg.includes("[ERROR]") || msg.includes("ERROR:")) level = "error";
  else if (msg.includes("[WARN]")) level = "warn";
  else if (msg.includes("[SUCCESS]") || msg.includes("Berhasil")) level = "success";
  else if (msg.includes("SYSTEM:") || msg.includes(">>>") || msg.includes("<<<")) level = "system";

  const ctxMatch = msg.match(/\[\w+\]\s+\[([^\]]+)\]/);
  if (ctxMatch) {
    context = ctxMatch[1];
    message = msg.replace(/^.*?\]\s+\[[^\]]+\]\s*/, "").trim();
  }

  return { level, context, message };
}

class JobQueue extends EventEmitter {
  constructor(queueMode) {
    super();
    this.queueMode = queueMode || "all";
    this.queue = [];
    this.isRunning = false;
    this.currentProcess = null;
    this.logs = [];
    this._stoppedManually = false;
    this._forceKillTimer = null;
  }

  addLog(msg) {
    const logStr = `[${new Date().toISOString().split("T")[1].split(".")[0]}] ${msg}`;
    this.logs.push(logStr);
    if (this.logs.length > 500) this.logs.shift();
    this.emit("log", logStr);

    try {
      const DataService = require("./dataService");
      const parsed = parseChildLog(msg);
      DataService.addLog(this.queueMode, parsed.level, parsed.context, parsed.message);
    } catch (_e) {}

    if (this.queueMode !== "all" && typeof queues !== "undefined" && queues.all) {
      queues.all.addLog(`[${this.queueMode.toUpperCase()}] ${msg}`);
    }
  }

  getLogs() {
    return this.logs;
  }

  getStatus() {
    return {
      isRunning: this.isRunning,
      stopping: this._stoppedManually,
      queueLength: this.queue.length,
    };
  }

  /**
   * Mode lain yang sedang memegang lock global.
   * Satu proses otomasi saja untuk mencegah dua browser/akun bertabrakan.
   * @returns {string|null}
   */
  _getBusyMode() {
    const busy = Object.entries(queues).find(
      ([mode, queue]) => mode !== this.queueMode && queue.isRunning,
    );
    return busy ? busy[0] : null;
  }

  _persistQueueState(mode, state) {
    try {
      require("./dataService").setQueueState(mode, state);
    } catch (error) {
      this.addLog(`[ERROR] Gagal menyimpan status antrean ${mode}: ${error.message}`);
    }
  }

  _readLaunchConfig() {
    try {
      const config = require("./dataService").getAppConfig();
      const headless = ["0", "false", false].includes(config.headless_mode) ? "false" : "true";
      return { config, headless };
    } catch (error) {
      this.addLog(`[ERROR] Otomasi tidak dimulai: konfigurasi tidak bisa dibaca: ${error.message}`);
      return null;
    }
  }

  /**
   * Satu-satunya pintu keluar proses child: lepas lock, simpan state, emit status.
   * @param {import("node:child_process").ChildProcess} proc
   * @param {string} mode
   * @param {string} label
   * @param {number|null} code
   * @param {Error|null} error
   */
  _finalizeProcess(proc, mode, label, code, error = null) {
    if (this.currentProcess !== proc) return;

    if (this._forceKillTimer) {
      clearTimeout(this._forceKillTimer);
      this._forceKillTimer = null;
    }

    const wasManual = this._stoppedManually;
    this._stoppedManually = false;

    if (error) {
      this.addLog(`[ERROR] ${label} gagal: ${error.message}`);
    } else if (wasManual) {
      this.addLog(`SYSTEM: ${label} dihentikan.`);
    } else {
      this.addLog(`SYSTEM: ${label} selesai dengan kode ${code}`);
    }

    this.isRunning = false;
    this.currentProcess = null;
    this._unwireLogPersist();

    this._persistQueueState(mode, {
      running: false,
      endedAt: new Date().toISOString(),
    });

    this.emit("status", this.getStatus());
    this.emit("done", {
      mode,
      label,
      code,
      error: error ? error.message : null,
      manual: wasManual,
      success: !error && code === 0 && !wasManual,
    });
  }

  /**
   * Shared spawn logic for all process types.
   * @param {string} scriptPath - Script to run
   * @param {string[]} args - CLI arguments
   * @param {string} mode - Queue mode for log tagging
   * @param {string} label - Human label for start/finish logs
   * @param {{ envOverrides?: Record<string, any>, stderrLevel?: string, stderrFilter?: Function }} [options]
   */
  _spawnProcess(
    scriptPath,
    args,
    mode,
    label,
    { envOverrides = undefined, stderrLevel = undefined, stderrFilter = undefined } = {},
  ) {
    if (this.isRunning) return false;

    const busyMode = this._getBusyMode();
    if (busyMode) {
      this.addLog(`SYSTEM: ${label} tidak dimulai; mode ${busyMode} masih berjalan.`);
      return false;
    }

    if (externalBusy) {
      this.addLog(`SYSTEM: ${label} tidak dimulai; operasi DM Threads sedang berjalan.`);
      return false;
    }

    this.isRunning = true;
    this.logs = [];
    this._stoppedManually = false;
    this.addLog(`SYSTEM: Memulai ${label}...`);
    this.emit("status", this.getStatus());

    // Wire batched persist hook for this mode
    this._wireLogPersist(mode);

    const env = { ...process.env, ...envOverrides };
    let child;
    try {
      child = spawn("node", [scriptPath, ...args], {
        cwd: path.join(__dirname, "../../../"),
        env,
      });
    } catch (error) {
      this.addLog(`[ERROR] Gagal memulai ${label}: ${error.message}`);
      this.isRunning = false;
      this._unwireLogPersist();
      this._persistQueueState(mode, {
        running: false,
        endedAt: new Date().toISOString(),
      });
      this.emit("status", this.getStatus());
      return false;
    }

    this.currentProcess = child;

    this._persistQueueState(mode, {
      running: true,
      pid: child.pid || null,
      startedAt: new Date().toISOString(),
    });

    child.stdout.on("data", (data) => {
      data
        .toString()
        .split("\n")
        .forEach((l) => {
          const trimmed = l.trim();
          if (trimmed) this.addLog(stripAnsi(trimmed));
        });
    });

    child.stderr.on("data", (data) => {
      data
        .toString()
        .split("\n")
        .forEach((l) => {
          const trimmed = l.trim();
          if (!trimmed) return;
          const clean = stripAnsi(trimmed);
          const level = stderrFilter ? stderrFilter(clean) : stderrLevel || "ERROR";
          this.addLog(level === "ERROR" && !clean.includes("[ERROR]") ? `[ERROR] ${clean}` : clean);
        });
    });

    child.on("close", (code) => this._finalizeProcess(child, mode, label, code));
    child.on("error", (error) => this._finalizeProcess(child, mode, label, null, error));

    return true;
  }

  startFullAutomation(mode = "all", accountId = null, commentTargetUrl = null) {
    const args = [`--mode=${mode}`];
    if (accountId) args.push(`--accountId=${accountId}`);
    if (commentTargetUrl) args.push(`--commentTargetUrl=${commentTargetUrl}`);

    // Plumb toggle headless dari config (headless_mode: '1' = headless, '0' = headful)
    const launch = this._readLaunchConfig();
    if (!launch) return false;

    return this._spawnProcess("main.js", args, mode, `Otomasi ${mode.toUpperCase()}`, {
      envOverrides: { HEADLESS: launch.headless },
      stderrFilter: (line) => (line.includes("[ERROR]") ? "ERROR" : "ERROR"),
    });
  }

  startAgent(accountId = null, limit = 5, targetUrl = null) {
    const args = [];
    if (accountId) args.push(`--accountId=${accountId}`);
    if (limit) args.push(`--limit=${limit}`);
    if (targetUrl) args.push(`--url=${targetUrl}`);

    const launch = this._readLaunchConfig();
    if (!launch) return false;

    return this._spawnProcess(
      path.join(__dirname, "../../../scripts/groqFbAgent.js"),
      args,
      "agent",
      "AI Agent",
      { envOverrides: { HEADLESS: launch.headless } },
    );
  }

  startScraper(url = null, profileDir = null, groupId = null) {
    const args = [];
    if (url) args.push(url);

    const launch = this._readLaunchConfig();
    if (!launch) return false;

    const envOverrides = {};
    if (profileDir) envOverrides.SCRAPER_PROFILE_DIR = profileDir;
    if (groupId) envOverrides.SCRAPER_GROUP_ID = String(groupId);
    envOverrides.HEADLESS = launch.headless;

    return this._spawnProcess(
      path.join(__dirname, "../../../scripts/scraper.js"),
      args,
      "scraper",
      "Scraper",
      {
        envOverrides,
        stderrLevel: "WARN",
      },
    );
  }

  startThreads({
    limit = 1,
    listingIds = [],
    accountId = null,
    profileDir = null,
    accountName = "",
    headless = false,
    dryRun = false,
    force = false,
    topic = "",
    scheduleId = null,
  } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 1, 10));
    const args = [`--limit=${safeLimit}`];
    if (accountId) args.push(`--account-id=${accountId}`);
    if (scheduleId) args.push(`--schedule-id=${scheduleId}`);
    const ids = (Array.isArray(listingIds) ? listingIds : [])
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0);
    if (ids.length) args.push(`--listing-ids=${ids.join(",")}`);
    if (headless) args.push("--headless");
    if (dryRun) args.push("--dry-run");
    if (force) args.push("--force");
    if (topic) args.push(`--topic=${topic}`);
    const envOverrides = {};
    if (profileDir) envOverrides.THREADS_PROFILE_DIR = profileDir;
    if (accountName) envOverrides.THREADS_ACCOUNT_NAME = accountName;
    return this._spawnProcess(
      path.join(__dirname, "../../../scripts/threads.js"),
      args,
      "threads",
      "Threads",
      { envOverrides },
    );
  }

  startThreadsSearch(searchId) {
    const id = Number(searchId);
    if (!Number.isSafeInteger(id) || id <= 0) return false;
    return this._spawnProcess(
      path.join(__dirname, "../../../scripts/threads-search.js"),
      [`--search-id=${id}`],
      "threads",
      "Pencarian Threads",
    );
  }

  startThreadsInteractionCheck(interactionId, attempt) {
    if (
      !Number.isSafeInteger(interactionId) ||
      interactionId <= 0 ||
      !Number.isSafeInteger(attempt) ||
      attempt <= 0
    )
      return false;
    return this._spawnProcess(
      path.join(__dirname, "../../../scripts/threads-interaction-check.js"),
      [`--interaction-id=${interactionId}`, `--check-attempt=${attempt}`],
      "threads",
      "Pemeriksaan interaksi Threads",
    );
  }

  startThreadsReplySync(postId) {
    const id = Number(postId);
    if (!Number.isSafeInteger(id) || id <= 0) return false;
    return this._spawnProcess(
      path.join(__dirname, "../../../scripts/threads-replies.js"),
      [`--post-id=${id}`],
      "threads",
      "Pemeriksaan balasan Threads",
    );
  }

  startThreadsLogin({ accountId = null, profileDir = null, accountName = "" } = {}) {
    const args = ["--login"];
    if (accountId) args.push(`--account-id=${accountId}`);
    const envOverrides = {};
    if (profileDir) envOverrides.THREADS_PROFILE_DIR = profileDir;
    if (accountName) envOverrides.THREADS_ACCOUNT_NAME = accountName;
    return this._spawnProcess(
      path.join(__dirname, "../../../scripts/threads.js"),
      args,
      "threads",
      "Login Threads",
      { envOverrides },
    );
  }

  startInstagram({
    limit = 1,
    listingIds = [],
    accountId = null,
    profileDir = null,
    accountName = "",
    headless = false,
    dryRun = false,
    force = false,
    scheduleId = null,
  } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 1, 10));
    const args = [`--limit=${safeLimit}`];
    if (accountId) args.push(`--account-id=${accountId}`);
    if (scheduleId) args.push(`--schedule-id=${scheduleId}`);
    const ids = (Array.isArray(listingIds) ? listingIds : [])
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0);
    if (ids.length) args.push(`--listing-ids=${ids.join(",")}`);
    if (headless) args.push("--headless");
    if (dryRun) args.push("--dry-run");
    if (force) args.push("--force");
    const envOverrides = {};
    if (profileDir) envOverrides.INSTAGRAM_PROFILE_DIR = profileDir;
    if (accountName) envOverrides.INSTAGRAM_ACCOUNT_NAME = accountName;
    return this._spawnProcess(
      path.join(__dirname, "../../../scripts/instagram.js"),
      args,
      "instagram",
      "Instagram",
      { envOverrides },
    );
  }

  startInstagramLogin({ accountId = null, profileDir = null, accountName = "" } = {}) {
    const args = ["--login"];
    if (accountId) args.push(`--account-id=${accountId}`);
    const envOverrides = {};
    if (profileDir) envOverrides.INSTAGRAM_PROFILE_DIR = profileDir;
    if (accountName) envOverrides.INSTAGRAM_ACCOUNT_NAME = accountName;
    return this._spawnProcess(
      path.join(__dirname, "../../../scripts/instagram.js"),
      args,
      "instagram",
      "Login Instagram",
      { envOverrides },
    );
  }

  startX({
    limit = 1,
    listingIds = [],
    accountId = null,
    profileDir = null,
    accountName = "",
    headless = false,
    dryRun = false,
    force = false,
    scheduleId = null,
  } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 1, 10));
    const args = [`--limit=${safeLimit}`];
    if (accountId) args.push(`--account-id=${accountId}`);
    if (scheduleId) args.push(`--schedule-id=${scheduleId}`);
    const ids = (Array.isArray(listingIds) ? listingIds : [])
      .map((id) => Number(id))
      .filter((id) => Number.isInteger(id) && id > 0);
    if (ids.length) args.push(`--listing-ids=${ids.join(",")}`);
    if (headless) args.push("--headless");
    if (dryRun) args.push("--dry-run");
    if (force) args.push("--force");
    const envOverrides = {};
    if (profileDir) envOverrides.X_PROFILE_DIR = profileDir;
    if (accountName) envOverrides.X_ACCOUNT_NAME = accountName;
    return this._spawnProcess(path.join(__dirname, "../../../scripts/x.js"), args, "x", "X", {
      envOverrides,
    });
  }

  startXLogin({ accountId = null, profileDir = null, accountName = "" } = {}) {
    const args = ["--login"];
    if (accountId) args.push(`--account-id=${accountId}`);
    const envOverrides = {};
    if (profileDir) envOverrides.X_PROFILE_DIR = profileDir;
    if (accountName) envOverrides.X_ACCOUNT_NAME = accountName;
    return this._spawnProcess(path.join(__dirname, "../../../scripts/x.js"), args, "x", "Login X", {
      envOverrides,
    });
  }

  startSundul(titlesOrAuto, accountName = "", profileDir = null, accountId = null) {
    const launch = this._readLaunchConfig();
    if (!launch) return false;
    let titlesFile = null;
    let args;
    if (Array.isArray(titlesOrAuto)) {
      titlesFile = writeTitlesFile(titlesOrAuto);
      args = [`--titles-file=${titlesFile}`];
    } else {
      args = ["--auto"];
    }

    const configuredMax = Number(launch.config.sundul_max_actions);
    const maxActions =
      Number.isInteger(configuredMax) && configuredMax > 0 ? Math.min(configuredMax, 100) : 20;
    args.push(`--max=${maxActions}`);

    const envOverrides = { HEADLESS: launch.headless };
    if (profileDir) {
      envOverrides.SUNDUL_PROFILE_DIR = profileDir;
      envOverrides.SUNDUL_ACCOUNT_NAME = accountName;
      envOverrides.SUNDUL_ACCOUNT_ID = accountId || accountName;
    }

    const started = this._spawnProcess(
      path.join(__dirname, "../../../scripts/sundul.js"),
      args,
      "sundul",
      "Sundul",
      { envOverrides },
    );

    if (!started) {
      cleanupTitlesFile(titlesFile);
      return false;
    }

    if (titlesFile && this.currentProcess) {
      const cleanup = () => cleanupTitlesFile(titlesFile);
      this.currentProcess.once("close", cleanup);
      this.currentProcess.once("error", cleanup);
    }
    return true;
  }

  stopAutomation() {
    if (this.isRunning && this.currentProcess) {
      if (this._stoppedManually) return true;

      const proc = this.currentProcess;
      this.addLog("SYSTEM: Mengirim sinyal stop (SIGTERM)...");
      this._stoppedManually = true;

      try {
        proc.kill("SIGTERM");
      } catch (error) {
        this.addLog(`[ERROR] Gagal mengirim SIGTERM: ${error.message}`);
      }

      // Fallback: force kill after 5s. Lock tetap dipegang sampai child close.
      if (this._forceKillTimer) clearTimeout(this._forceKillTimer);
      this._forceKillTimer = setTimeout(() => {
        try {
          proc.kill("SIGKILL");
          this.addLog("SYSTEM: Force kill (SIGKILL) karena proses tidak merespon.");
        } catch (_e) {
          /* already dead */
        }
      }, 5000);
      if (this._forceKillTimer.unref) this._forceKillTimer.unref();

      this.emit("status", this.getStatus());
      return true;
    }
    return false;
  }

  _wireLogPersist(mode) {
    try {
      const DataService = require("../services/dataService");
      // Register batch hook: Logger flushes an array of {level, context, message}
      Logger.setPersistHook(mode, (batch) => {
        const rows = batch.map((entry) => ({
          mode,
          level: entry.level,
          context: entry.context,
          message: entry.message,
        }));
        DataService.addLogBatch(rows);
      });
    } catch (_e) {
      // DataService might not be ready yet
    }
  }

  _unwireLogPersist() {
    Logger.setPersistHook(this.queueMode, null);
  }
}

// Store separate instances by mode
const queues = {
  marketplace: new JobQueue("marketplace"),
  viral: new JobQueue("viral"),
  comment: new JobQueue("comment"),
  all: new JobQueue("all"),
  chat: new JobQueue("chat"),
  agent: new JobQueue("agent"),
  scraper: new JobQueue("scraper"),
  sundul: new JobQueue("sundul"),
  threads: new JobQueue("threads"),
  instagram: new JobQueue("instagram"),
  x: new JobQueue("x"),
};

function getRunningModes() {
  const modes = Object.entries(queues)
    .filter(([, queue]) => queue.isRunning)
    .map(([mode]) => mode);
  if (externalBusy && !modes.includes("dm")) modes.push("dm");
  return modes;
}

module.exports = {
  getQueue: (mode) => {
    const targetMode = mode || "all";
    if (!Object.prototype.hasOwnProperty.call(queues, targetMode)) {
      throw new RangeError(`Unsupported queue mode: ${targetMode}`);
    }
    return queues[targetMode];
  },
  getAllQueues: () => queues,
  getRunningModes,
  isAnyRunning: () => externalBusy || getRunningModes().length > 0,
  setExternalBusy: (busy) => {
    externalBusy = Boolean(busy);
  },
  // Compatibility properties for backward compat with default root tests / generic imports
  startFullAutomation: (mode, accountId) =>
    module.exports.getQueue(mode).startFullAutomation(mode, accountId),
  stopAutomation: () => {
    let stopped = false;
    for (const q of Object.values(queues)) {
      if (q.stopAutomation()) stopped = true;
    }
    return stopped;
  },
  getStatus: () => queues.all.getStatus(),
  getLogs: () => queues.all.getLogs(),
  on: (event, listener) => queues.all.on(event, listener),
  removeListener: (event, listener) => queues.all.removeListener(event, listener),
  emit: (event, ...args) => queues.all.emit(event, ...args),
};
