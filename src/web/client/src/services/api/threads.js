import { requestJson } from "./http";

export const threadsApi = {
  getThreadsInteractions: ({ accountId = "", status = "", beforeId = null } = {}, signal) => {
    const params = new URLSearchParams();
    if (accountId) params.set("accountId", accountId);
    if (status) params.set("status", status);
    if (beforeId) params.set("beforeId", String(beforeId));
    return requestJson(
      `/api/threads/interactions?${params}`,
      { signal },
      "Gagal memuat riwayat Threads",
    );
  },

  checkThreadsInteraction: (id, accountId) =>
    requestJson(
      `/api/threads/interactions/${id}/check`,
      { method: "POST", body: { accountId } },
      "Gagal memulai pemeriksaan",
    ),

  startThreadsSearch: (data) =>
    requestJson("/api/threads/searches", { method: "POST", body: data }, "Gagal memulai pencarian"),

  getLatestThreadsSearch: (accountId, source = "search") =>
    requestJson(
      `/api/threads/searches/latest?accountId=${encodeURIComponent(accountId)}&source=${encodeURIComponent(source)}`,
      {},
      "Gagal memuat pencarian terakhir",
    ),

  getThreadsSearch: (id) =>
    requestJson(`/api/threads/searches/${id}`, {}, "Gagal memuat hasil pencarian"),

  stopThreadsAgent: (id) =>
    requestJson(`/api/threads/searches/${id}/stop`, { method: "POST" }, "Gagal menghentikan agent"),

  getThreadsReplies: (postId) =>
    requestJson(`/api/threads/posts/${postId}/replies`, {}, "Gagal memuat balasan"),

  syncThreadsReplies: (postId) =>
    requestJson(
      `/api/threads/posts/${postId}/replies/sync`,
      { method: "POST" },
      "Gagal memulai pemeriksaan",
    ),

  markThreadsReply: (id, handled) =>
    requestJson(
      `/api/threads/replies/${id}/handled`,
      { method: "POST", body: { handled } },
      "Gagal memperbarui balasan",
    ),

  getThreadsSchedules: (accountId) =>
    requestJson(
      `/api/threads/schedules?${new URLSearchParams({ accountId })}`,
      {},
      "Gagal memuat jadwal",
    ),

  createThreadsSchedule: (data) =>
    requestJson("/api/threads/schedules", { method: "POST", body: data }, "Gagal menyimpan jadwal"),

  cancelThreadsSchedule: (id) =>
    requestJson(
      `/api/threads/schedules/${id}/cancel`,
      { method: "POST" },
      "Gagal membatalkan jadwal",
    ),

  getThreadsPreview: (listingId) =>
    requestJson(
      `/api/threads/preview?${new URLSearchParams({ listingId })}`,
      {},
      "Gagal memuat preview Threads",
    ),

  getThreadsPosts: (accountId) => {
    const params = new URLSearchParams();
    if (accountId) params.set("accountId", accountId);
    return requestJson(`/api/threads/posts?${params}`, {}, "Gagal memuat riwayat Threads");
  },

  resolveThreadsPost: (id, data) =>
    requestJson(
      `/api/threads/posts/${id}/resolve`,
      { method: "POST", body: data },
      "Gagal memperbarui status",
    ),

  runThreads: (data = {}) =>
    requestJson("/api/threads/run", { method: "POST", body: data }, "Failed to start Threads"),

  loginThreads: (accountId) =>
    requestJson(
      "/api/threads/login",
      { method: "POST", body: accountId ? { accountId } : {} },
      "Failed to open Threads login",
    ),

  getThreadsDmThreads: (accountId) => {
    const params = new URLSearchParams();
    if (accountId) params.set("accountId", accountId);
    return requestJson(`/api/threads/dm/threads?${params}`, {}, "Gagal memuat DM Threads");
  },

  getThreadsDmMessages: (key) =>
    requestJson(
      `/api/threads/dm/threads/${encodeURIComponent(key)}/messages`,
      {},
      "Gagal memuat pesan DM Threads",
    ),

  syncThreadsDm: (accountId = "") =>
    requestJson(
      "/api/threads/dm/sync",
      { method: "POST", body: accountId ? { accountId } : {} },
      "Gagal menyinkronkan DM Threads",
    ),

  sendThreadsDm: (data) =>
    requestJson(
      "/api/threads/dm/send",
      { method: "POST", body: data },
      "Gagal mengirim DM Threads",
    ),

  runThreadsDmFollowup: (accountId = "") =>
    requestJson(
      "/api/threads/dm/followup",
      { method: "POST", body: accountId ? { accountId } : {} },
      "Follow-up DM Threads terhenti",
    ),
};
