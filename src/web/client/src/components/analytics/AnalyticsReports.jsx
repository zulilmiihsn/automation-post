import { Check, ChevronDown, ChevronUp } from "lucide-react";
import { dayTotal, dayErrors, formatDuration, fmtDate, dayNarrative } from "./analyticsFormatters";
import { formatRupiah } from "../../utils/formatters";
import styles from "../../pages/Analytics.module.css";

function ReportDetailView({ detail }) {
  const levelCards = [
    ["Log aktivitas", detail.summary.logs, styles.toneMuted],
    ["Aksi berhasil", detail.summary.actions, styles.toneSuccess],
    ["Log peringatan", detail.summary.levels.warn, styles.toneWarning],
    ["Aksi gagal", detail.summary.errorCount, styles.toneDanger],
  ];

  return (
    <div className={styles.reportDetails}>
      <div className={styles.detailKpiGrid}>
        {levelCards.map(([label, value, toneClass]) => (
          <div key={label} className={styles.detailKpiCard}>
            <div className={styles.detailKpiLabel}>{label}</div>
            <strong className={`${styles.detailKpiVal} ${toneClass}`}>{value}</strong>
          </div>
        ))}
      </div>

      <section>
        <h4 className={styles.detailSectionTitle}>Riwayat Jalan Bot ({detail.runs.length})</h4>
        {detail.runs.length ? (
          <div className={styles.detailStack}>
            {detail.runs.map((run) => (
              <div key={run.run_id} className={styles.runRow}>
                <strong>
                  {run.mode.toUpperCase()} · {run.status}
                </strong>
                <span className={styles.toneMuted}>{formatDuration(run.duration_ms)}</span>
                <span className={styles.toneMuted}>
                  {run.accounts_count} akun · {run.listings_count} produk · {run.success_count}{" "}
                  sukses · {run.failed_count} gagal
                </span>
                <span className={styles.toneMuted}>
                  {run.started_at?.slice(11, 16)}
                  {run.ended_at ? `–${run.ended_at.slice(11, 16)}` : " · masih berjalan"}
                </span>
                {run.error_message && <span className={styles.runError}>{run.error_message}</span>}
              </div>
            ))}
          </div>
        ) : (
          <p className={styles.mutedText}>Belum ada sesi automasi tercatat.</p>
        )}
      </section>

      <section>
        <h4 className={styles.detailSectionTitle}>Performa akun</h4>
        {detail.accounts.length ? (
          <div className={styles.detailStack}>
            {detail.accounts.map((account) => (
              <div key={account.id} className={styles.detailFlexRow}>
                <strong>{account.name}</strong>
                <span className={styles.toneMuted}>
                  {account.events} aktivitas ·{" "}
                  <b className={styles.toneSuccess}>{account.success} berhasil</b> ·{" "}
                  <b className={styles.toneWarning}>{account.warn} peringatan</b> ·{" "}
                  <b className={styles.toneDanger}>{account.error} error</b>
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className={styles.mutedText}>Tidak ada aktivitas akun tercatat.</p>
        )}
      </section>

      <section>
        <h4 className={styles.detailSectionTitle}>
          Produk Berhasil Diposting ({detail.listings.length})
        </h4>
        {detail.listings.length ? (
          <div className={styles.detailStack}>
            {detail.listings.map((listing) => (
              <div key={listing.id} className={styles.detailFlexRow}>
                <span>{listing.title}</span>
                <span className={styles.kvValue}>
                  {formatRupiah(listing.price || 0)} · {listing.status}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className={styles.mutedText}>Tidak ada listing dengan waktu posting di tanggal ini.</p>
        )}
      </section>

      <section>
        <h4 className={styles.detailSectionTitle}>Masalah & kejadian terbaru</h4>
        {detail.timeline.length ? (
          <div className={styles.timelineScroll}>
            {detail.timeline.map((event, index) => (
              <div key={`${event.timestamp}-${index}`} className={styles.timelineRow}>
                <span className={styles.toneMuted}>{event.timestamp?.slice(11, 16)}</span>
                <strong
                  className={`${styles.timelineLevel} ${
                    event.level === "error"
                      ? styles.toneDanger
                      : event.level === "warn"
                        ? styles.toneWarning
                        : styles.toneSuccess
                  }`}
                >
                  {event.level}
                </strong>
                <span className={styles.timelineMsg}>
                  {event.account ? `[${event.account}] ` : ""}
                  {event.message}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className={styles.mutedText}>Tidak ada error atau kejadian penting pada hari ini.</p>
        )}
      </section>

      <p className={styles.detailFootnote}>
        Hasil posting dan share dihitung dari event automasi terstruktur. Like, komentar, dan chat
        belum dicatat terstruktur.
      </p>
    </div>
  );
}

export default function AnalyticsReports({
  reports,
  expandedReport,
  reportDetails,
  reportLoading,
  reportError,
  copied,
  onToggleReportDetails,
  onCopyReport,
}) {
  const grand = reports.reduce((a, r) => a + dayTotal(r), 0);
  const errAll = reports.reduce((a, r) => a + dayErrors(r), 0);
  const avg = reports.length > 0 ? Math.round(grand / reports.length) : 0;
  const busiest =
    reports.length > 0
      ? reports.reduce((m, r) => (dayTotal(r) > dayTotal(m) ? r : m), reports[0])
      : null;

  return (
    <div className={styles.card}>
      <h3 className={styles.cardHeading}>Laporan Harian</h3>
      <div className={styles.reportSummaryStrip}>
        <span>
          <strong>{reports.length}</strong> hari
        </span>
        <span>
          <strong>{grand}</strong> total aksi
        </span>
        <span>
          Rata-rata <strong>{avg}</strong>/hari
        </span>
        {busiest && (
          <span>
            Tersibuk: <strong>{fmtDate(busiest.report_date)}</strong> ({dayTotal(busiest)})
          </span>
        )}
        <span>
          Error: <strong className={errAll > 0 ? styles.toneDanger : undefined}>{errAll}</strong>
        </span>
      </div>

      {reports.length > 0 ? (
        <div className={styles.reportList}>
          {reports.map((r, i) => {
            const total = dayTotal(r);
            const prev = reports[i + 1];
            const dPost = prev ? dayTotal(r) - dayTotal(prev) : null;
            const verdict =
              dayErrors(r) > 0 || (r.failed_runs || 0) > 0
                ? { label: "Ada gagal", className: styles.verdictDanger }
                : total > 0 || (r.actual_runs || 0) > 0
                  ? { label: "Beres", className: styles.verdictSuccess }
                  : { label: "Sepi", className: styles.verdictIdle };

            const isExpanded = expandedReport === r.report_date;

            return (
              <div key={r.report_date || i} className={styles.reportCard}>
                <div className={styles.reportHeader}>
                  <span className={styles.reportDateGroup}>
                    <span className={styles.reportDate}>{fmtDate(r.report_date)}</span>
                    {dPost != null && (
                      <span
                        className={
                          dPost > 0
                            ? styles.deltaUp
                            : dPost < 0
                              ? styles.deltaDown
                              : styles.deltaFlat
                        }
                      >
                        {dPost > 0 ? `+${dPost}` : dPost < 0 ? `${dPost}` : "sama"} post vs kemarin
                      </span>
                    )}
                  </span>
                  <span className={styles.reportActions}>
                    <span className={`${styles.verdictPill} ${verdict.className}`}>
                      {verdict.label}
                    </span>
                    <button
                      type="button"
                      className={`btn btn-outline ${styles.smallBtn}`}
                      onClick={() => onToggleReportDetails(r.report_date)}
                      aria-expanded={isExpanded}
                    >
                      {isExpanded ? (
                        <ChevronUp size={13} aria-hidden="true" />
                      ) : (
                        <ChevronDown size={13} aria-hidden="true" />
                      )}
                      <span>{isExpanded ? "Tutup rincian" : "Rincian"}</span>
                    </button>
                    <button
                      type="button"
                      className={`btn btn-outline ${styles.smallBtn}`}
                      onClick={() => onCopyReport(r, i)}
                    >
                      {copied === i ? (
                        <>
                          <Check size={12} aria-hidden="true" /> Tersalin
                        </>
                      ) : (
                        "Salin"
                      )}
                    </button>
                    <span className={styles.kvValue}>{total} aksi</span>
                  </span>
                </div>

                <p className={styles.reportNarrative}>{dayNarrative(r)}</p>

                <div className={styles.reportMetaRow}>
                  <span>
                    Marketplace: <strong>{r.actual_posts || 0}</strong>
                  </span>
                  <span>
                    Post Feed: <strong>{r.actual_feed_posts || 0}</strong>
                  </span>
                  <span>
                    Sebar grup: <strong>{r.actual_shares || 0}</strong>
                  </span>
                  <span>
                    Berhasil masuk: <strong>{total}</strong>
                  </span>
                  <span>
                    Jalan bot: <strong>{r.actual_runs || 0}</strong>
                  </span>
                  <span>
                    Durasi: <strong>{formatDuration(r.duration_ms)}</strong>
                  </span>
                  {(r.failed_runs || 0) > 0 && (
                    <span className={styles.reportMetaDanger}>
                      Sesi gagal: <strong>{r.failed_runs}</strong>
                    </span>
                  )}
                  <span className={dayErrors(r) > 0 ? styles.reportMetaDanger : undefined}>
                    Error: <strong>{dayErrors(r)}</strong>
                  </span>
                </div>

                {isExpanded && (
                  <>
                    {reportLoading === r.report_date ? (
                      <div className={styles.reportDetails}>
                        <div className={styles.mutedText}>
                          Memuat aktivitas akun, listing, dan error...
                        </div>
                      </div>
                    ) : reportError ? (
                      <div className={styles.reportDetails}>
                        <div role="alert" className={styles.toneDanger}>
                          {reportError}
                        </div>
                      </div>
                    ) : reportDetails[r.report_date] ? (
                      <ReportDetailView detail={reportDetails[r.report_date]} />
                    ) : null}
                  </>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className={styles.emptyReports}>
          Belum ada laporan yang dibuat. Laporan dibuat di akhir setiap hari otomatisasi.
        </div>
      )}
    </div>
  );
}
