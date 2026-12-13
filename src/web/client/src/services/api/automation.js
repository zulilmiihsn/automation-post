import { requestJson } from "./http";

export const automationApi = {
  runAgent: (data) =>
    requestJson("/api/run-agent", { method: "POST", body: data }, "Failed to start agent"),

  stopAgent: () => requestJson("/api/stop-agent", { method: "POST" }, "Failed to stop agent"),

  runSundul: (data) =>
    requestJson("/api/run-sundul", { method: "POST", body: data }, "Failed to start sundul"),

  getAgentStats: () =>
    requestJson("/api/agent/stats", { parseError: false }, "Failed to fetch agent stats"),

  getAgentInteractions: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.limit) qs.set("limit", params.limit);
    if (params.author) qs.set("author", params.author);
    return requestJson(
      `/api/agent/interactions?${qs.toString()}`,
      { parseError: false },
      "Failed to fetch agent interactions",
    );
  },

  getAgentMemories: (params = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.limit) qs.set("limit", params.limit);
    return requestJson(
      `/api/agent/memories?${qs.toString()}`,
      { parseError: false },
      "Failed to fetch memories",
    );
  },

  getSchedules: () =>
    requestJson("/api/schedules", { parseError: false }, "Failed to fetch schedules"),

  addSchedule: (data) =>
    requestJson("/api/schedules", { method: "POST", body: data }, "Failed to add schedule"),

  updateSchedule: (id, data) =>
    requestJson(
      `/api/schedules/${id}`,
      { method: "PUT", body: data, parseError: false },
      "Failed to update schedule",
    ),

  deleteSchedule: (id) =>
    requestJson(
      `/api/schedules/${id}`,
      { method: "DELETE", parseError: false },
      "Failed to delete schedule",
    ),

  getAnalyticsActivity: (days = 7) =>
    requestJson(
      `/api/analytics/activity?days=${days}`,
      { parseError: false },
      "Failed to fetch analytics",
    ),

  getListingStats: () =>
    requestJson(
      "/api/analytics/listing-stats",
      { parseError: false },
      "Failed to fetch listing stats",
    ),

  getDailyReports: (limit = 30) =>
    requestJson(
      `/api/reports/daily?limit=${limit}`,
      { parseError: false },
      "Failed to fetch reports",
    ),

  getDailyReportDetails: (date) =>
    requestJson(
      `/api/reports/daily/${encodeURIComponent(date)}`,
      { parseError: false },
      "Failed to fetch report details",
    ),

  generateReport: () =>
    requestJson(
      "/api/reports/generate",
      { method: "POST", parseError: false },
      "Failed to generate report",
    ),
};
