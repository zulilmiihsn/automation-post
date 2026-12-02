async function instagramRequest(path, options = {}) {
  const res = await fetch(`/api/instagram${path}`, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const failure = new Error(err.error || "Instagram request failed");
    failure.code = err.code;
    throw failure;
  }
  return res.json();
}

export const api = {
  getAutomationStatus: async (signal) => {
    const response = await fetch("/api/automation-status", { signal });
    if (!response.ok) throw new Error("Status antrean belum dapat dimuat.");
    const result = await response.json();
    const flags = [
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
    if (
      !result ||
      typeof result !== "object" ||
      typeof result.isAnyRunning !== "boolean" ||
      !Array.isArray(result.runningModes) ||
      !result.runningModes.every((mode) => typeof mode === "string") ||
      flags.some((key) => typeof result[key] !== "boolean")
    )
      throw new Error("Respons status antrean tidak valid.");
    return {
      ...result,
      isAnyRunning:
        result.isAnyRunning || result.runningModes.length > 0 || flags.some((key) => result[key]),
    };
  },
  getConfig: async () => {
    const res = await fetch("/api/config");
    if (!res.ok) throw new Error("Failed to fetch config");
    return res.json();
  },
  setConfig: async (key, value) => {
    const res = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, value }),
    });
    if (!res.ok) throw new Error("Failed to save config");
    return res.json();
  },
  getAccounts: async () => {
    const res = await fetch("/api/accounts");
    if (!res.ok) throw new Error("Failed to fetch accounts");
    return res.json();
  },
  getThreadsAccounts: async () => {
    const res = await fetch("/api/threads/accounts");
    if (!res.ok) throw new Error("Failed to fetch Threads accounts");
    return res.json();
  },
  createThreadsAccount: async (data) => {
    const res = await fetch("/api/threads/accounts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to create Threads account");
    }
    return res.json();
  },
  deleteThreadsAccount: async (id) => {
    const res = await fetch(`/api/threads/accounts/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to delete Threads account");
    }
    return res.json();
  },
  loginThreadsAccount: async (id) => {
    const res = await fetch(`/api/threads/accounts/${id}/login`, { method: "POST" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to start Threads login");
    }
    return res.json();
  },
  getListings: async () => {
    const res = await fetch("/api/listings");
    if (!res.ok) throw new Error("Failed to fetch listings");
    return res.json();
  },
  getPhotoHealth: async () => {
    const res = await fetch("/api/listings/photo-health");
    if (!res.ok) throw new Error("Failed to fetch photo health");
    return res.json();
  },
  deletePhoto: async (photo) => {
    const res = await fetch("/api/photos", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ photo }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to delete photo");
    }
    return res.json();
  },
  createListing: async (data) => {
    const res = await fetch("/api/listings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to create listing");
    }
    return res.json();
  },
  updateListing: async (id, data) => {
    const res = await fetch(`/api/listings/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to update listing");
    }
    return res.json();
  },
  deleteListing: async (id) => {
    const res = await fetch(`/api/listings/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to delete listing");
    }
    return res.json();
  },
  deleteAccount: async (id) => {
    const res = await fetch(`/api/accounts/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to delete account");
    }
    return res.json();
  },
  bulkUpdateListings: async (ids, updates) => {
    const res = await fetch("/api/listings/bulk-update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids, updates }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to bulk update listings");
    }
    return res.json();
  },
  bulkDeleteListings: async (ids) => {
    const res = await fetch("/api/listings/bulk-delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to bulk delete listings");
    }
    return res.json();
  },
  trashListings: async (ids) => {
    const res = await fetch("/api/listings/trash", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to trash listings");
    }
    return res.json();
  },
  restoreTrash: async (trashIds) => {
    const res = await fetch("/api/listings/restore", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trashIds }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to restore listings");
    }
    return res.json();
  },
  listTrash: async (limit = 100) => {
    const res = await fetch(`/api/listings/trash?limit=${limit}`);
    if (!res.ok) throw new Error("Failed to fetch trash");
    return res.json();
  },
  deleteTrashPermanent: async (trashIds) => {
    const res = await fetch("/api/listings/trash/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ trashIds }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to delete trash");
    }
    return res.json();
  },
  listOrphans: async () => {
    const res = await fetch("/api/photos/orphans");
    if (!res.ok) throw new Error("Failed to scan orphans");
    return res.json();
  },
  cleanOrphans: async (limit = 200) => {
    const res = await fetch("/api/photos/clean", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ limit }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to clean orphans");
    }
    return res.json();
  },
  generateTags: async (data) => {
    const res = await fetch("/api/listings/generate-tags", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to generate tags");
    }
    return res.json();
  },
  generateFields: async (data) => {
    const res = await fetch("/api/listings/generate-fields", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to generate fields");
    }
    return res.json();
  },
  uploadPhotos: async (formData) => {
    const res = await fetch("/api/upload", {
      method: "POST",
      body: formData,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to upload photos");
    }
    return res.json();
  },
  cloneToAppliance: async (data = {}) => {
    const res = await fetch("/api/listings/clone-to-appliance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to clone listings");
    }
    return res.json();
  },

  // --- AI Agent ---
  runAgent: async (data) => {
    const res = await fetch("/api/run-agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to start agent");
    }
    return res.json();
  },
  stopAgent: async () => {
    const res = await fetch("/api/stop-agent", { method: "POST" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to stop agent");
    }
    return res.json();
  },
  runSundul: async (data) => {
    const res = await fetch("/api/run-sundul", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to start sundul");
    }
    return res.json();
  },
  getThreadsInteractions: async ({ accountId = "", status = "", beforeId = null } = {}, signal) => {
    const params = new URLSearchParams();
    if (accountId) params.set("accountId", accountId);
    if (status) params.set("status", status);
    if (beforeId) params.set("beforeId", String(beforeId));
    const res = await fetch(`/api/threads/interactions?${params}`, { signal });
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memuat riwayat Threads");
    return res.json();
  },
  checkThreadsInteraction: async (id, accountId) => {
    const res = await fetch(`/api/threads/interactions/${id}/check`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId }),
    });
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memulai pemeriksaan");
    return res.json();
  },
  startThreadsSearch: async (data) => {
    const res = await fetch("/api/threads/searches", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memulai pencarian");
    return res.json();
  },
  getLatestThreadsSearch: async (accountId, source = "search") => {
    const res = await fetch(
      `/api/threads/searches/latest?accountId=${encodeURIComponent(accountId)}&source=${encodeURIComponent(source)}`,
    );
    if (!res.ok)
      throw new Error(
        (await res.json().catch(() => ({}))).error || "Gagal memuat pencarian terakhir",
      );
    return res.json();
  },
  getThreadsSearch: async (id) => {
    const res = await fetch(`/api/threads/searches/${id}`);
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memuat hasil pencarian");
    return res.json();
  },
  stopThreadsAgent: async (id) => {
    const res = await fetch(`/api/threads/searches/${id}/stop`, { method: "POST" });
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal menghentikan agent");
    return res.json();
  },
  getThreadsReplies: async (postId) => {
    const res = await fetch(`/api/threads/posts/${postId}/replies`);
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memuat balasan");
    return res.json();
  },
  syncThreadsReplies: async (postId) => {
    const res = await fetch(`/api/threads/posts/${postId}/replies/sync`, { method: "POST" });
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memulai pemeriksaan");
    return res.json();
  },
  markThreadsReply: async (id, handled) => {
    const res = await fetch(`/api/threads/replies/${id}/handled`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ handled }),
    });
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memperbarui balasan");
    return res.json();
  },
  getThreadsSchedules: async (accountId) => {
    const res = await fetch(`/api/threads/schedules?${new URLSearchParams({ accountId })}`);
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memuat jadwal");
    return res.json();
  },
  createThreadsSchedule: async (data) => {
    const res = await fetch("/api/threads/schedules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal menyimpan jadwal");
    return res.json();
  },
  cancelThreadsSchedule: async (id) => {
    const res = await fetch(`/api/threads/schedules/${id}/cancel`, { method: "POST" });
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal membatalkan jadwal");
    return res.json();
  },
  getThreadsPreview: async (listingId) => {
    const res = await fetch(`/api/threads/preview?${new URLSearchParams({ listingId })}`);
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memuat preview Threads");
    return res.json();
  },
  getThreadsPosts: async (accountId) => {
    const params = new URLSearchParams();
    if (accountId) params.set("accountId", accountId);
    const res = await fetch(`/api/threads/posts?${params}`);
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memuat riwayat Threads");
    return res.json();
  },
  resolveThreadsPost: async (id, data) => {
    const res = await fetch(`/api/threads/posts/${id}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok)
      throw new Error((await res.json().catch(() => ({}))).error || "Gagal memperbarui status");
    return res.json();
  },
  runThreads: async (data = {}) => {
    const res = await fetch("/api/threads/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to start Threads");
    }
    return res.json();
  },
  loginThreads: async () => {
    const res = await fetch("/api/threads/login", { method: "POST" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to open Threads login");
    }
    return res.json();
  },

  // --- Instagram channel ---
  getInstagramAccounts: () => instagramRequest("/accounts"),
  createInstagramAccount: (data) =>
    instagramRequest("/accounts", { method: "POST", body: JSON.stringify(data) }),
  deleteInstagramAccount: (id) =>
    instagramRequest(`/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }),
  loginInstagramAccount: (accountId) =>
    fetch("/api/instagram/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(accountId ? { accountId } : {}),
    }).then(async (res) => {
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Login gagal");
      return res.json();
    }),
  runInstagram: (data = {}) =>
    fetch("/api/instagram/run", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    }).then(async (res) => {
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Run gagal");
      return res.json();
    }),
  getInstagramPreview: (listingId) =>
    instagramRequest(`/preview?listingId=${encodeURIComponent(listingId)}`),
  getInstagramPosts: (accountId) =>
    instagramRequest(accountId ? `/posts?accountId=${encodeURIComponent(accountId)}` : "/posts"),
  getInstagramSchedules: (accountId) =>
    instagramRequest(`/schedules?accountId=${encodeURIComponent(accountId)}`),
  createInstagramSchedule: (data) =>
    instagramRequest("/schedules", { method: "POST", body: JSON.stringify(data) }),
  cancelInstagramSchedule: (id) =>
    instagramRequest(`/schedules/${encodeURIComponent(id)}/cancel`, { method: "POST" }),
  getInstagramAnalytics: (accountId) =>
    instagramRequest(
      accountId ? `/analytics?accountId=${encodeURIComponent(accountId)}` : "/analytics",
    ),
  captureInstagramMetrics: (data) =>
    instagramRequest("/metrics/capture", { method: "POST", body: JSON.stringify(data) }),
  getInstagramThreads: (accountId) =>
    instagramRequest(
      accountId ? `/threads?accountId=${encodeURIComponent(accountId)}` : "/threads",
    ),
  getInstagramMessages: (key) => instagramRequest(`/threads/${encodeURIComponent(key)}/messages`),
  syncInstagramThreads: () => instagramRequest("/threads/sync", { method: "POST" }),
  sendInstagramMessage: (data) =>
    instagramRequest("/send", { method: "POST", body: JSON.stringify(data) }),
  runInstagramFollowup: () => instagramRequest("/followup", { method: "POST" }),

  // --- Persistent Logs ---
  getLogs: async (params = {}) => {
    const qs = new URLSearchParams();
    if (params.mode) qs.set("mode", params.mode);
    if (params.level) qs.set("level", params.level);
    if (params.search) qs.set("search", params.search);
    if (params.limit) qs.set("limit", params.limit);
    if (params.before) qs.set("before", params.before);
    const res = await fetch(`/api/logs?${qs.toString()}`);
    if (!res.ok) throw new Error("Failed to fetch logs");
    return res.json();
  },
  clearLogs: async (olderThanDays = 7) => {
    const res = await fetch("/api/logs", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ olderThanDays }),
    });
    if (!res.ok) throw new Error("Failed to clear logs");
    return res.json();
  },
  getLogStats: async () => {
    const res = await fetch("/api/logs/stats");
    if (!res.ok) throw new Error("Failed to fetch log stats");
    return res.json();
  },

  // --- AI Intelligence ---
  suggestPrice: async (data) => {
    const res = await fetch("/api/listings/suggest-price", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to suggest price");
    }
    return res.json();
  },
  detectDuplicates: async (title) => {
    const res = await fetch("/api/listings/detect-duplicates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
    if (!res.ok) throw new Error("Failed to detect duplicates");
    return res.json();
  },

  // --- Agent Analytics ---
  getAgentStats: async () => {
    const res = await fetch("/api/agent/stats");
    if (!res.ok) throw new Error("Failed to fetch agent stats");
    return res.json();
  },
  getAgentInteractions: async (params = {}) => {
    const qs = new URLSearchParams();
    if (params.limit) qs.set("limit", params.limit);
    if (params.author) qs.set("author", params.author);
    const res = await fetch(`/api/agent/interactions?${qs.toString()}`);
    if (!res.ok) throw new Error("Failed to fetch agent interactions");
    return res.json();
  },
  getAgentMemories: async (params = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set("search", params.search);
    if (params.limit) qs.set("limit", params.limit);
    const res = await fetch(`/api/agent/memories?${qs.toString()}`);
    if (!res.ok) throw new Error("Failed to fetch memories");
    return res.json();
  },

  // --- Chat inbox ---
  getChatThreads: async (params = {}) => {
    const qs = new URLSearchParams();
    if (params.accountId) qs.set("accountId", params.accountId);
    if (params.limit) qs.set("limit", params.limit);
    const res = await fetch(`/api/chat/threads?${qs.toString()}`);
    if (!res.ok) throw new Error("Failed to fetch chat threads");
    return res.json();
  },
  getChatMessages: async (threadKey) => {
    const b64 = btoa(unescape(encodeURIComponent(threadKey)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    const res = await fetch(`/api/chat/threads/${b64}/messages`);
    if (!res.ok) throw new Error("Failed to fetch chat messages");
    return res.json();
  },
  readChatThread: async (threadKey) => {
    const b64 = btoa(unescape(encodeURIComponent(threadKey)))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replaceAll("=", "");
    const res = await fetch(`/api/chat/threads/${b64}/read`, { method: "POST" });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to read thread");
    }
    return res.json();
  },
  syncChatInbox: async (accountId, limit = 30) => {
    const res = await fetch("/api/chat/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, limit }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to sync inbox");
    }
    return res.json();
  },
  runChatFollowup: async (accountId) => {
    const res = await fetch("/api/chat/followup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to run followup");
    }
    return res.json();
  },
  sendChatMessage: async (accountId, threadKey, text) => {
    const res = await fetch("/api/chat/send", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ accountId, threadKey, text }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      const error = new Error(err.error || "Failed to send message");
      error.code = err.code;
      throw error;
    }
    return res.json();
  },
  generateChatReply: async (threadKey, engine) => {
    const res = await fetch("/api/chat/reply/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ threadKey, engine }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to generate reply");
    }
    return res.json();
  },
  planChatAgent: async (instruction, engine) => {
    const res = await fetch("/api/chat/agent/plan", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ instruction, engine }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err.error || "Failed to plan chat agent");
    }
    return res.json();
  },

  // --- Health ---
  getHealth: async () => {
    const res = await fetch("/api/health");
    if (!res.ok) throw new Error("Failed to fetch health");
    return res.json();
  },
  getActionBudget: async (accountId) => {
    const qs = accountId ? `?accountId=${accountId}` : "";
    const res = await fetch(`/api/health/action-budget${qs}`);
    if (!res.ok) throw new Error("Failed to fetch action budget");
    return res.json();
  },

  // --- Groups ---
  getGroups: async () => {
    const res = await fetch("/api/groups");
    if (!res.ok) throw new Error("Failed to fetch groups");
    return res.json();
  },
  addGroup: async (data) => {
    const res = await fetch("/api/groups", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error("Failed to add group");
    return res.json();
  },
  updateGroup: async (id, data) => {
    const res = await fetch(`/api/groups/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error("Failed to update group");
    return res.json();
  },
  deleteGroup: async (id) => {
    const res = await fetch(`/api/groups/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Failed to delete group");
    return res.json();
  },
  toggleGroup: async (id, isActive) => {
    const res = await fetch(`/api/groups/${id}/toggle`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ isActive }),
    });
    if (!res.ok) throw new Error("Failed to toggle group");
    return res.json();
  },
  activateGroupExclusive: async (id) => {
    const res = await fetch(`/api/groups/${id}/activate-exclusive`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
    });
    if (!res.ok) throw new Error("Failed to activate group exclusively");
    return res.json();
  },
  addGroupListing: async (groupId, listingId) => {
    const res = await fetch(`/api/groups/${groupId}/listings`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ listingId }),
    });
    if (!res.ok) throw new Error("Failed to add listing to group");
    return res.json();
  },
  removeGroupListing: async (groupId, listingId) => {
    const res = await fetch(`/api/groups/${groupId}/listings/${listingId}`, {
      method: "DELETE",
    });
    if (!res.ok) throw new Error("Failed to remove listing from group");
    return res.json();
  },

  // --- Schedules ---
  getSchedules: async () => {
    const res = await fetch("/api/schedules");
    if (!res.ok) throw new Error("Failed to fetch schedules");
    return res.json();
  },
  addSchedule: async (data) => {
    const res = await fetch("/api/schedules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    const result = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(result.error || "Failed to add schedule");
    return result;
  },
  updateSchedule: async (id, data) => {
    const res = await fetch(`/api/schedules/${id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    });
    if (!res.ok) throw new Error("Failed to update schedule");
    return res.json();
  },
  deleteSchedule: async (id) => {
    const res = await fetch(`/api/schedules/${id}`, { method: "DELETE" });
    if (!res.ok) throw new Error("Failed to delete schedule");
    return res.json();
  },

  // --- Notifications ---
  getNotifications: async (params = {}) => {
    const qs = new URLSearchParams();
    if (params.unreadOnly) qs.set("unreadOnly", "true");
    if (params.limit) qs.set("limit", params.limit);
    const res = await fetch(`/api/notifications?${qs.toString()}`);
    if (!res.ok) throw new Error("Failed to fetch notifications");
    return res.json();
  },
  getUnreadCount: async () => {
    const res = await fetch("/api/notifications/unread-count");
    if (!res.ok) throw new Error("Failed to fetch unread count");
    return res.json();
  },
  markNotificationRead: async (id) => {
    const res = await fetch(`/api/notifications/${id}/read`, { method: "POST" });
    if (!res.ok) throw new Error("Failed to mark read");
    return res.json();
  },
  markAllNotificationsRead: async () => {
    const res = await fetch("/api/notifications/read-all", { method: "POST" });
    if (!res.ok) throw new Error("Failed to mark all read");
    return res.json();
  },
  clearNotifications: async ({ readOnly = false } = {}) => {
    const suffix = readOnly ? "?readOnly=true" : "";
    const res = await fetch(`/api/notifications${suffix}`, { method: "DELETE" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Gagal menghapus notifikasi (HTTP ${res.status})`);
    return data;
  },

  // --- Analytics & Reports ---
  getAnalyticsActivity: async (days = 7) => {
    const res = await fetch(`/api/analytics/activity?days=${days}`);
    if (!res.ok) throw new Error("Failed to fetch analytics");
    return res.json();
  },
  getListingStats: async () => {
    const res = await fetch("/api/analytics/listing-stats");
    if (!res.ok) throw new Error("Failed to fetch listing stats");
    return res.json();
  },
  resetFailedListings: async () => {
    const res = await fetch("/api/listings/reset-failed", { method: "POST" });
    if (!res.ok) throw new Error("Failed to reset failed listing statuses");
    return res.json();
  },
  getDailyReports: async (limit = 30) => {
    const res = await fetch(`/api/reports/daily?limit=${limit}`);
    if (!res.ok) throw new Error("Failed to fetch reports");
    return res.json();
  },
  getDailyReportDetails: async (date) => {
    const res = await fetch(`/api/reports/daily/${encodeURIComponent(date)}`);
    if (!res.ok) throw new Error("Failed to fetch report details");
    return res.json();
  },
  generateReport: async () => {
    const res = await fetch("/api/reports/generate", { method: "POST" });
    if (!res.ok) throw new Error("Failed to generate report");
    return res.json();
  },
};
