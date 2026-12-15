import { requestJson } from "./http";

export const contentBankApi = {
  getAccountPresets: () => requestJson("/api/account-presets", {}, "Gagal memuat preset akun"),

  createAccountPreset: (data) =>
    requestJson(
      "/api/account-presets",
      { method: "POST", body: data },
      "Gagal menyimpan preset akun",
    ),

  deleteAccountPreset: (id) =>
    requestJson(
      `/api/account-presets/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      "Gagal menghapus preset akun",
    ),

  getContentBank: (space = "growth") => {
    const params = new URLSearchParams();
    if (space) params.set("space", space);
    return requestJson(`/api/content-bank?${params}`, {}, "Gagal memuat bank konten");
  },

  createContentItem: (data) =>
    requestJson("/api/content-bank", { method: "POST", body: data }, "Gagal menyimpan konten"),

  updateContentItem: (id, data) =>
    requestJson(
      `/api/content-bank/${encodeURIComponent(id)}`,
      { method: "PUT", body: data },
      "Gagal memperbarui konten",
    ),

  deleteContentItem: (id) =>
    requestJson(
      `/api/content-bank/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      "Gagal menghapus konten",
    ),

  publishContentTarget: (targetId) =>
    requestJson(
      `/api/content-bank/targets/${encodeURIComponent(targetId)}/publish`,
      { method: "POST" },
      "Gagal memposting target",
    ),

  cancelContentTarget: (targetId) =>
    requestJson(
      `/api/content-bank/targets/${encodeURIComponent(targetId)}/cancel`,
      { method: "POST" },
      "Gagal membatalkan jadwal target",
    ),

  getAffiliateItems: () => requestJson("/api/affiliate/items", {}, "Gagal memuat link affiliate"),

  createAffiliateItem: (data) =>
    requestJson(
      "/api/affiliate/items",
      { method: "POST", body: data },
      "Gagal menambah link affiliate",
    ),

  updateAffiliateItem: (id, data) =>
    requestJson(
      `/api/affiliate/items/${encodeURIComponent(id)}`,
      { method: "PUT", body: data },
      "Gagal memperbarui link affiliate",
    ),

  deleteAffiliateItem: (id) =>
    requestJson(
      `/api/affiliate/items/${encodeURIComponent(id)}`,
      { method: "DELETE" },
      "Gagal menghapus link affiliate",
    ),

  draftAffiliatePlaybook: (data) =>
    requestJson("/api/affiliate/draft", { method: "POST", body: data }, "Gagal membuat draft AI"),
};

export function resolveAssetUrl(imagePath) {
  if (!imagePath) return "";
  const raw = String(imagePath).trim();
  if (!raw) return "";
  if (raw.startsWith("https://") || raw.startsWith("http://") || raw.startsWith("/")) {
    return raw;
  }
  const normalized = raw.replaceAll("\\", "/").replace(/^assets\//i, "");
  return `/assets/${normalized}`;
}

export function isSafeHttpUrl(value) {
  if (!value) return false;
  try {
    const parsed = new URL(String(value).trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

const SQLITE_UTC_PATTERN = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/;

export function parseApiDate(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  const iso = SQLITE_UTC_PATTERN.test(raw) ? `${raw.replace(" ", "T")}Z` : raw;
  const parsed = new Date(iso);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatScheduleTime(value) {
  const parsed = parseApiDate(value);
  if (!parsed) return "Belum dijadwalkan";
  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(parsed);
}

export function toDatetimeLocalValue(value) {
  const parsed = parseApiDate(value);
  if (!parsed) return "";
  const pad = (n) => String(n).padStart(2, "0");
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(parsed.getHours())}:${pad(parsed.getMinutes())}`;
}
