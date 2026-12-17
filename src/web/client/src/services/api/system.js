import { requestJson } from "./http";

const AUTOMATION_FLAGS = [
  "isRunningMp",
  "isRunningViral",
  "isRunningComment",
  "isRunningSundul",
  "isRunningThreads",
  "isRunningInstagram",
  "isRunningChat",
  "isRunningAgent",
  "isRunningScraper",
];

export const systemApi = {
  getAutomationStatus: async (signal) => {
    const response = await fetch("/api/automation-status", { signal });
    if (!response.ok) throw new Error("Status antrean belum dapat dimuat.");
    const result = await response.json();
    if (
      !result ||
      typeof result !== "object" ||
      typeof result.isAnyRunning !== "boolean" ||
      !Array.isArray(result.runningModes) ||
      !result.runningModes.every((mode) => typeof mode === "string") ||
      AUTOMATION_FLAGS.some((key) => typeof result[key] !== "boolean")
    ) {
      throw new Error("Respons status antrean tidak valid.");
    }
    return {
      ...result,
      isAnyRunning:
        result.isAnyRunning ||
        result.runningModes.length > 0 ||
        AUTOMATION_FLAGS.some((key) => result[key]),
    };
  },

  getConfig: () => requestJson("/api/config", { parseError: false }, "Failed to fetch config"),

  setConfig: (key, value) =>
    requestJson(
      "/api/config",
      { method: "POST", body: { key, value }, parseError: false },
      "Failed to save config",
    ),

  getApiSecrets: () => requestJson("/api/settings/secrets", {}, "Gagal memuat integrasi API"),

  saveApiSecrets: ({ values = {}, clearKeys = [] }) =>
    requestJson(
      "/api/settings/secrets",
      { method: "PUT", body: { values, clearKeys } },
      "Gagal menyimpan pengaturan API",
    ),

  deleteApiSecret: (key) =>
    requestJson(
      `/api/settings/secrets/${encodeURIComponent(key)}`,
      { method: "DELETE" },
      "Gagal menghapus kredensial API",
    ),

  testApiSecretGroup: (group) =>
    requestJson(
      `/api/settings/secrets/test/${encodeURIComponent(group)}`,
      { method: "POST" },
      "Tes koneksi API gagal",
    ),

  getLogs: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.mode) qs.set("mode", params.mode);
    if (params.level) qs.set("level", params.level);
    if (params.search) qs.set("search", params.search);
    if (params.limit) qs.set("limit", params.limit);
    if (params.before) qs.set("before", params.before);
    return requestJson(`/api/logs?${qs.toString()}`, { parseError: false }, "Failed to fetch logs");
  },

  clearLogs: (olderThanDays = 7) =>
    requestJson(
      "/api/logs",
      { method: "DELETE", body: { olderThanDays }, parseError: false },
      "Failed to clear logs",
    ),

  getLogStats: () =>
    requestJson("/api/logs/stats", { parseError: false }, "Failed to fetch log stats"),

  getHealth: () => requestJson("/api/health", { parseError: false }, "Failed to fetch health"),

  getActionBudget: (accountId) => {
    const qs = accountId ? `?accountId=${accountId}` : "";
    return requestJson(
      `/api/health/action-budget${qs}`,
      { parseError: false },
      "Failed to fetch action budget",
    );
  },

  getNotifications: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.unreadOnly) qs.set("unreadOnly", "true");
    if (params.limit) qs.set("limit", params.limit);
    return requestJson(
      `/api/notifications?${qs.toString()}`,
      { parseError: false },
      "Failed to fetch notifications",
    );
  },

  getUnreadCount: () =>
    requestJson(
      "/api/notifications/unread-count",
      { parseError: false },
      "Failed to fetch unread count",
    ),

  markNotificationRead: (id) =>
    requestJson(
      `/api/notifications/${id}/read`,
      { method: "POST", parseError: false },
      "Failed to mark read",
    ),

  markAllNotificationsRead: () =>
    requestJson(
      "/api/notifications/read-all",
      { method: "POST", parseError: false },
      "Failed to mark all read",
    ),

  clearNotifications: ({ readOnly = false } = {}) => {
    const suffix = readOnly ? "?readOnly=true" : "";
    return requestJson(
      `/api/notifications${suffix}`,
      { method: "DELETE" },
      (res, err) => err.error || `Gagal menghapus notifikasi (HTTP ${res.status})`,
    );
  },
};
