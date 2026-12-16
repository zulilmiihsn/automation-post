import { requestJson } from "./http";

export const youtubeApi = {
  getYouTubeStatus: () => requestJson("/api/youtube/status", {}, "Gagal memuat status YouTube API"),

  getYouTubeAccounts: () =>
    requestJson("/api/youtube/accounts", {}, "Gagal memuat daftar channel YouTube"),

  createYouTubeAccount: (name) =>
    requestJson(
      "/api/youtube/accounts",
      { method: "POST", body: { name } },
      "Gagal menambah channel YouTube",
    ),

  toggleYouTubeAccount: (id, isActive) =>
    requestJson(
      `/api/youtube/accounts/${encodeURIComponent(id)}/toggle`,
      { method: "POST", body: { isActive } },
      "Gagal mengubah status channel YouTube",
    ),

  startYouTubeOAuth: (id) =>
    requestJson(
      `/api/youtube/accounts/${encodeURIComponent(id)}/oauth/start`,
      { method: "POST" },
      "Gagal memulai koneksi Google YouTube",
    ),

  logoutYouTubeAccount: (id) =>
    requestJson(
      `/api/youtube/accounts/${encodeURIComponent(id)}/logout`,
      { method: "POST" },
      "Gagal memutuskan koneksi channel YouTube",
    ),

  deleteYouTubeAccount: (id) =>
    requestJson(
      `/api/youtube/accounts/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      "Gagal menghapus channel YouTube",
    ),

  getYouTubeUploads: (accountId = "") => {
    const qs = accountId ? `?accountId=${encodeURIComponent(accountId)}` : "";
    return requestJson(`/api/youtube/uploads${qs}`, {}, "Gagal memuat riwayat upload YouTube");
  },

  uploadYouTubeVideo: (payload) =>
    requestJson(
      "/api/youtube/upload",
      { method: "POST", body: payload },
      "Gagal mengupload video ke YouTube",
    ),

  uploadVideoFile: (formData) =>
    requestJson(
      "/api/upload-video",
      { method: "POST", body: formData },
      "Gagal mengunggah file video",
    ),
};
