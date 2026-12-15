const STATUS_LABELS = {
  scheduled: "Terjadwal",
  pending: "Terjadwal",
  running: "Diproses",
  posting: "Diproses",
  published: "Sudah Tayang",
  submitted: "Sudah Tayang",
  completed: "Sudah Tayang",
  verified: "Sudah Tayang",
  unverified: "Belum Dipastikan",
  uncertain: "Belum Dipastikan",
  failed: "Gagal",
  error: "Gagal",
  cancelled: "Dibatalkan",
  canceled: "Dibatalkan",
  missed: "Terlewat",
  skipped: "Dilewati",
};

const OK_STATUSES = new Set(["published", "submitted", "completed", "verified"]);
const WARN_STATUSES = new Set([
  "scheduled",
  "pending",
  "running",
  "posting",
  "unverified",
  "uncertain",
  "skipped",
]);
const ERR_STATUSES = new Set(["failed", "error", "cancelled", "canceled", "missed"]);

export function formatChannelStatus(status) {
  const normalized = String(status || "")
    .trim()
    .toLowerCase();
  if (!normalized) return "-";
  return STATUS_LABELS[normalized] || String(status).trim();
}

export function channelStatusTone(status) {
  const normalized = String(status || "")
    .trim()
    .toLowerCase();
  if (OK_STATUSES.has(normalized)) return "ok";
  if (WARN_STATUSES.has(normalized)) return "warn";
  if (ERR_STATUSES.has(normalized)) return "err";
  return "";
}
