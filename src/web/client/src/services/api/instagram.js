import { requestJson } from "./http";

const instagramRequest = (path, options = {}, fallbackError = "Instagram request failed") =>
  requestJson(`/api/instagram${path}`, options, fallbackError);

export const instagramApi = {
  getInstagramAccounts: () => instagramRequest("/accounts"),

  createInstagramAccount: (data) => instagramRequest("/accounts", { method: "POST", body: data }),

  deleteInstagramAccount: (id) =>
    instagramRequest(`/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }),

  toggleInstagramAccount: (id, isActive) =>
    instagramRequest(
      `/accounts/${encodeURIComponent(id)}/toggle`,
      { method: "POST", body: { isActive: Boolean(isActive) } },
      "Gagal mengubah status akun Instagram",
    ),

  logoutInstagramAccount: (id) =>
    instagramRequest(
      `/accounts/${encodeURIComponent(id)}/logout`,
      { method: "POST" },
      "Gagal keluar dari akun Instagram",
    ),

  loginInstagramAccount: (accountId) =>
    instagramRequest(
      "/login",
      { method: "POST", body: accountId ? { accountId } : {} },
      "Login gagal",
    ),

  runInstagram: (data = {}) =>
    instagramRequest("/run", { method: "POST", body: data }, "Run gagal"),

  getInstagramPreview: (listingId) =>
    instagramRequest(`/preview?listingId=${encodeURIComponent(listingId)}`),

  getInstagramPosts: (accountId) =>
    instagramRequest(accountId ? `/posts?accountId=${encodeURIComponent(accountId)}` : "/posts"),

  getInstagramSchedules: (accountId) =>
    instagramRequest(`/schedules?accountId=${encodeURIComponent(accountId)}`),

  createInstagramSchedule: (data) => instagramRequest("/schedules", { method: "POST", body: data }),

  cancelInstagramSchedule: (id) =>
    instagramRequest(`/schedules/${encodeURIComponent(id)}/cancel`, { method: "POST" }),

  getInstagramAnalytics: (accountId) =>
    instagramRequest(
      accountId ? `/analytics?accountId=${encodeURIComponent(accountId)}` : "/analytics",
    ),

  captureInstagramMetrics: (data) =>
    instagramRequest("/metrics/capture", { method: "POST", body: data }),

  getInstagramThreads: (accountId) =>
    instagramRequest(
      accountId ? `/threads?accountId=${encodeURIComponent(accountId)}` : "/threads",
    ),

  getInstagramMessages: (key) => instagramRequest(`/threads/${encodeURIComponent(key)}/messages`),

  syncInstagramThreads: (accountId = "") =>
    instagramRequest("/threads/sync", {
      method: "POST",
      body: accountId ? { accountId } : {},
    }),

  sendInstagramMessage: (data) => instagramRequest("/send", { method: "POST", body: data }),

  runInstagramFollowup: (accountId = "") =>
    instagramRequest("/followup", {
      method: "POST",
      body: accountId ? { accountId } : {},
    }),
};
