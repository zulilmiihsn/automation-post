import { requestJson } from "./http";

const xRequest = (path, options = {}, fallbackError = "Permintaan X gagal") =>
  requestJson(`/api/x${path}`, options, fallbackError);

export const xApi = {
  getXAccounts: () => xRequest("/accounts", {}, "Gagal memuat akun X"),

  createXAccount: (data) =>
    xRequest("/accounts", { method: "POST", body: data }, "Gagal menambah akun X"),

  deleteXAccount: (id) =>
    xRequest(`/accounts/${encodeURIComponent(id)}`, { method: "DELETE" }, "Gagal menghapus akun X"),

  toggleXAccount: (id, isActive) =>
    xRequest(
      `/accounts/${encodeURIComponent(id)}/toggle`,
      { method: "POST", body: { isActive: Boolean(isActive) } },
      "Gagal mengubah status akun X",
    ),

  logoutXAccount: (id) =>
    xRequest(
      `/accounts/${encodeURIComponent(id)}/logout`,
      { method: "POST" },
      "Gagal keluar dari akun X",
    ),

  loginXAccount: (accountId) =>
    xRequest(
      "/login",
      { method: "POST", body: accountId ? { accountId } : {} },
      "Login X gagal dibuka",
    ),

  runX: (data = {}) => xRequest("/run", { method: "POST", body: data }, "Gagal memulai posting X"),

  getXPreview: (listingId) =>
    xRequest(`/preview?listingId=${encodeURIComponent(listingId)}`, {}, "Gagal memuat preview X"),

  getXPosts: (accountId) =>
    xRequest(
      accountId ? `/posts?accountId=${encodeURIComponent(accountId)}` : "/posts",
      {},
      "Gagal memuat riwayat post X",
    ),

  getXSchedules: (accountId) =>
    xRequest(`/schedules?accountId=${encodeURIComponent(accountId)}`, {}, "Gagal memuat jadwal X"),

  createXSchedule: (data) =>
    xRequest("/schedules", { method: "POST", body: data }, "Gagal membuat jadwal X"),

  cancelXSchedule: (id) =>
    xRequest(
      `/schedules/${encodeURIComponent(id)}/cancel`,
      { method: "POST" },
      "Gagal membatalkan jadwal X",
    ),

  searchXPosts: (data) =>
    xRequest("/search", { method: "POST", body: data }, "Gagal mencari postingan buyer di X"),

  getXSearches: (accountId) =>
    xRequest(
      accountId ? `/searches?accountId=${encodeURIComponent(accountId)}` : "/searches",
      {},
      "Gagal memuat riwayat pencarian X",
    ),

  getXSearchResults: (id) =>
    xRequest(`/searches/${encodeURIComponent(id)}/results`, {}, "Gagal memuat hasil pencarian X"),

  generateXReplyDraft: (data) =>
    xRequest("/replies/draft", { method: "POST", body: data }, "Gagal membuat draf balasan AI"),

  replyToXPost: (data) =>
    xRequest("/replies", { method: "POST", body: data }, "Gagal mengirim balasan X"),

  getXReplies: (accountId) =>
    xRequest(
      accountId ? `/replies?accountId=${encodeURIComponent(accountId)}` : "/replies",
      {},
      "Gagal memuat riwayat balasan X",
    ),

  getXDmThreads: (accountId) =>
    xRequest(
      accountId ? `/dm/threads?accountId=${encodeURIComponent(accountId)}` : "/dm/threads",
      {},
      "Gagal memuat daftar DM X",
    ),

  getXDmMessages: (key) =>
    xRequest(`/dm/threads/${encodeURIComponent(key)}/messages`, {}, "Gagal memuat pesan DM X"),

  syncXDm: (accountId = "") =>
    xRequest(
      "/dm/sync",
      { method: "POST", body: accountId ? { accountId } : {} },
      "Gagal menyinkronkan DM X",
    ),

  sendXDm: (data) => xRequest("/dm/send", { method: "POST", body: data }, "Gagal mengirim DM X"),

  runXDmFollowup: (accountId = "") =>
    xRequest(
      "/dm/followup",
      { method: "POST", body: accountId ? { accountId } : {} },
      "Follow-up DM X terhenti",
    ),
};
