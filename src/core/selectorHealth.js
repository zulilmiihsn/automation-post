// @ts-check

const DEGRADED_FALLBACK_THRESHOLD = 0.5;
const ALERT_COOLDOWN_MS = 5 * 60 * 1000;

/**
 * @typedef {{ ok: number, fail: number, fallback: number, lastResort: boolean, lastOkAt?: string, lastFailAt?: string, lastSelector?: string }} RawSelectorStat
 * @typedef {{ key: string, type: "selector_failing" | "selector_degraded", severity: "error" | "warn", message: string, timestamp: string }} SelectorAlert
 */

/** @type {Map<string, RawSelectorStat>} */
const stats = new Map();

/** @type {Map<string, number>} */
const alertTimestamps = new Map();

/** @type {Array<(alert: SelectorAlert) => void>} */
let alertListeners = [];

/**
 * Subscribe to proactive selector degradation/failure alerts.
 *
 * @param {(alert: SelectorAlert) => void} listener
 * @returns {() => void}
 */
function onAlert(listener) {
  alertListeners.push(listener);
  return () => {
    alertListeners = alertListeners.filter((fn) => fn !== listener);
  };
}

/**
 * Emit a throttled alert (in-memory listeners + persisted health event).
 *
 * @param {string} key
 * @param {"selector_failing" | "selector_degraded"} type
 * @param {"error" | "warn"} severity
 * @param {string} message
 */
function emitAlert(key, type, severity, message) {
  const dedupeKey = `${key}:${type}`;
  const nowMs = Date.now();
  const lastMs = alertTimestamps.get(dedupeKey) || 0;
  if (nowMs - lastMs < ALERT_COOLDOWN_MS) return;
  alertTimestamps.set(dedupeKey, nowMs);

  /** @type {SelectorAlert} */
  const alert = { key, type, severity, message, timestamp: new Date(nowMs).toISOString() };

  for (const listener of alertListeners) {
    try {
      listener(alert);
    } catch (_e) {}
  }

  try {
    const DataService = require("../web/services/dataService");
    if (typeof DataService.addHealthEvent === "function") {
      DataService.addHealthEvent("selector_health", type, message, severity);
    }
  } catch (_e) {}
}

/**
 * Compute status classification for a selector entry.
 *
 * @param {RawSelectorStat} entry
 * @returns {"healthy" | "degraded" | "failing"}
 */
function classifyStatus(entry) {
  if (entry.fail > 0 && entry.ok === 0) return "failing";
  if (entry.fail > 0 && entry.fail >= entry.ok) return "failing";
  const rate = entry.ok > 0 ? entry.fallback / entry.ok : 0;
  if (entry.lastResort || entry.fail > 0 || rate >= DEGRADED_FALLBACK_THRESHOLD) {
    return "degraded";
  }
  return "healthy";
}

/**
 * Record one selector lookup attempt.
 *
 * @param {string} key Logical selector group identifier
 * @param {number} idx Matched index in fallback chain, or -1 on total failure
 * @param {number} total Total selectors in the chain
 * @param {string} [selector] Matched or failed selector string (optional)
 */
function record(key, idx, total, selector) {
  if (!key) return;
  let s = stats.get(key);
  if (!s) {
    s = { ok: 0, fail: 0, fallback: 0, lastResort: false };
    stats.set(key, s);
  }
  const now = new Date().toISOString();
  if (selector) s.lastSelector = selector;

  if (idx < 0) {
    s.fail++;
    s.lastFailAt = now;
    emitAlert(
      key,
      "selector_failing",
      "error",
      `Semua selector gagal untuk [${key}] (total=${total}, fail=${s.fail}).`,
    );
  } else {
    s.ok++;
    s.lastOkAt = now;
    if (idx > 0) s.fallback++;
    if (total > 1 && idx === total - 1) {
      s.lastResort = true;
      emitAlert(
        key,
        "selector_degraded",
        "warn",
        `Selector [${key}] jatuh ke fallback terakhir (idx=${idx}/${total - 1}).`,
      );
    }
  }
}

/**
 * Return raw per-key statistics (backward-compatible shape plus enriched telemetry).
 *
 * @returns {Record<string, import("../types").SelectorHealthEntry>}
 */
function report() {
  /** @type {Record<string, import("../types").SelectorHealthEntry>} */
  const out = {};
  for (const [key, entry] of stats.entries()) {
    const rate = entry.ok > 0 ? entry.fallback / entry.ok : 0;
    out[key] = {
      ...entry,
      fallbackRate: Number(rate.toFixed(4)),
      status: classifyStatus(entry),
    };
  }
  return out;
}

/**
 * Return aggregate selector health summary for monitoring endpoints.
 *
 * @returns {import("../types").SelectorHealthSummary}
 */
function summary() {
  const selectors = report();
  const keys = Object.keys(selectors);
  const degradedKeys = keys.filter((k) => selectors[k].status === "degraded");
  const failingKeys = keys.filter((k) => selectors[k].status === "failing");
  const healthy = keys.length - degradedKeys.length - failingKeys.length;
  return {
    total: keys.length,
    healthy,
    degraded: degradedKeys.length,
    failing: failingKeys.length,
    degradedKeys,
    failingKeys,
    selectors,
  };
}

function reset() {
  stats.clear();
  alertTimestamps.clear();
}

/**
 * Fallback rate (0..1) for a specific selector key.
 *
 * @param {string} key
 * @returns {number}
 */
function fallbackRate(key) {
  const s = stats.get(key);
  if (!s || !s.ok) return 0;
  return s.fallback / s.ok;
}

module.exports = {
  DEGRADED_FALLBACK_THRESHOLD,
  ALERT_COOLDOWN_MS,
  onAlert,
  record,
  report,
  summary,
  reset,
  fallbackRate,
};
