export const dayTotal = (r) => r.actual_actions ?? 0;

export const dayErrors = (r) => r.actual_errors ?? r.errors_count ?? 0;

export const formatDuration = (value) => {
  const seconds = Math.max(0, Math.round((Number(value) || 0) / 1000));
  if (seconds < 60) return `${seconds} dtk`;
  const minutes = Math.floor(seconds / 60);
  return `${minutes} mnt ${seconds % 60} dtk`;
};

export const fmtDate = (iso) => {
  try {
    return new Date(`${iso}T00:00:00`).toLocaleDateString("id-ID", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  } catch {
    return iso;
  }
};

export const dayNarrative = (r) => {
  const posts = r.actual_posts || 0;
  const feedPosts = r.actual_feed_posts || 0;
  const shares = r.actual_shares || 0;
  const errors = dayErrors(r);
  const runs = r.actual_runs || 0;
  const failedRuns = r.failed_runs || 0;

  if (posts === 0 && feedPosts === 0 && shares === 0 && errors === 0) {
    return runs > 0
      ? `${runs} sesi automasi tercatat${failedRuns ? `, ${failedRuns} gagal` : ""}; belum ada aksi terkonfirmasi.`
      : "Belum ada sesi atau aksi automasi pada tanggal ini.";
  }

  const parts = [];
  if (posts > 0) parts.push(`${posts} listing berhasil diposting ke Marketplace`);
  if (feedPosts > 0) parts.push(`${feedPosts} post Feed berhasil dibuat`);
  if (shares > 0) parts.push(`${shares} share grup berhasil`);
  if (errors > 0) parts.push(`${errors} aksi gagal perlu ditinjau`);
  if (failedRuns > 0) parts.push(`${failedRuns} sesi automasi gagal`);
  return `${parts.join(". ")}.`;
};

export const buildReportClipboardText = (r, detail) => {
  const baseLines = [
    `Laporan Harian Autopost — ${fmtDate(r.report_date)}`,
    `Post Marketplace: ${r.actual_posts || 0}`,
    `Post Feed: ${r.actual_feed_posts || 0}`,
    `Share grup: ${r.actual_shares || 0}`,
    `Aksi gagal: ${dayErrors(r)}`,
    `Sesi automasi: ${r.actual_runs || 0} | Durasi: ${formatDuration(r.duration_ms)}`,
    `Sesi gagal: ${r.failed_runs || 0}`,
    dayNarrative(r),
  ];

  const detailLines = detail
    ? [
        "",
        `Akun beraktivitas: ${detail.summary.accounts}`,
        `Marketplace: ${detail.summary.posts} | Feed: ${detail.summary.feedPosts} | Share grup: ${detail.summary.shares}`,
        `Aksi berhasil: ${detail.summary.actions} | Aksi gagal: ${detail.summary.errorCount} | Log terminal: ${detail.summary.logs}`,
        `Sesi: ${detail.summary.runs} | Sesi gagal: ${detail.summary.failedRuns} | Durasi total: ${formatDuration(detail.summary.durationMs)}`,
        ...(detail.runs || []).map(
          (run) =>
            `Run ${run.mode}: ${run.status}, ${formatDuration(run.duration_ms)}, ${run.accounts_count} akun, ${run.listings_count} produk, ${run.success_count} sukses, ${run.failed_count} gagal`,
        ),
        ...(detail.accounts || []).map(
          (a) => `Akun ${a.name}: ${a.success} berhasil, ${a.warn} peringatan, ${a.error} error`,
        ),
        ...(detail.errors || []).map(
          (e) => `Error ${e.timestamp}: ${e.account ? `[${e.account}] ` : ""}${e.message}`,
        ),
      ]
    : [];

  return [...baseLines, ...detailLines].join("\n");
};
