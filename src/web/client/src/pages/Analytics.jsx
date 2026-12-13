import { useState, useEffect, useCallback } from "react";
import { FileText } from "lucide-react";
import { api } from "../services/api";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";
import AnalyticsOverview from "../components/analytics/AnalyticsOverview";
import AnalyticsReports from "../components/analytics/AnalyticsReports";
import { buildReportClipboardText } from "../components/analytics/analyticsFormatters";
import styles from "./Analytics.module.css";

export default function Analytics({ onOpenProducts }) {
  const toast = useToast();
  const confirm = useConfirm();
  const [activity, setActivity] = useState([]);
  const [listingStats, setListingStats] = useState([]);
  const [reports, setReports] = useState([]);
  const [health, setHealth] = useState(null);
  const [days, setDays] = useState(7);
  const [tab, setTab] = useState("overview");
  const [loading, setLoading] = useState(true);
  const [expandedReport, setExpandedReport] = useState(null);
  const [reportDetails, setReportDetails] = useState({});
  const [reportLoading, setReportLoading] = useState(null);
  const [reportError, setReportError] = useState("");
  const [failedResetError, setFailedResetError] = useState("");
  const [copied, setCopied] = useState(null);

  const fetchData = useCallback(async () => {
    try {
      const [act, ls, rep, h] = await Promise.all([
        api.getAnalyticsActivity(days),
        api.getListingStats(),
        api.getDailyReports(14),
        api.getHealth(),
      ]);
      setActivity(act || []);
      setListingStats(ls || []);
      setReports(rep || []);
      setHealth(h);
    } catch (err) {
      console.error("Analytics fetch error:", err);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    const task = window.setTimeout(fetchData, 0);
    return () => window.clearTimeout(task);
  }, [fetchData]);

  const totals = activity.reduce(
    (acc, d) => ({
      posts: acc.posts + (d.posts || 0),
      likes: acc.likes + (d.likes || 0),
      comments: acc.comments + (d.comments || 0),
      shares: acc.shares + (d.shares || 0),
      chats: acc.chats + (d.chats || 0),
      errors: acc.errors + (d.errors || 0),
      successes: acc.successes + (d.successes || 0),
      attempts: acc.attempts + (d.attempts || 0),
    }),
    { posts: 0, likes: 0, comments: 0, shares: 0, chats: 0, errors: 0, successes: 0, attempts: 0 },
  );

  const failedProducts = listingStats
    .filter((ls) => ls.status === "failed")
    .reduce((acc, ls) => acc + (ls.count || 0), 0);

  const toggleReportDetails = async (date) => {
    if (expandedReport === date) {
      setExpandedReport(null);
      return;
    }
    setExpandedReport(date);
    setReportError("");
    if (reportDetails[date]) return;
    setReportLoading(date);
    try {
      const detail = await api.getDailyReportDetails(date);
      setReportDetails((prev) => ({ ...prev, [date]: detail }));
    } catch (err) {
      setReportError(err.message || "Gagal memuat rincian laporan.");
    } finally {
      setReportLoading(null);
    }
  };

  const copyReport = async (r, i) => {
    try {
      await navigator.clipboard.writeText(
        buildReportClipboardText(r, reportDetails[r.report_date]),
      );
    } catch (error) {
      toast.error(`Gagal menyalin laporan: ${error.message}`);
      return;
    }
    setCopied(i);
    setTimeout(() => setCopied(null), 2000);
  };

  const resetFailedProducts = async () => {
    if (
      !(await confirm(
        `Tandai ${failedProducts} produk berstatus gagal menjadi siap? Produk tidak dihapus.`,
      ))
    )
      return;
    setFailedResetError("");
    setLoading(true);
    try {
      const result = await api.resetFailedListings();
      await fetchData();
      toast.success(`${result.count || 0} produk ditandai siap`);
    } catch (err) {
      setFailedResetError(err.message || "Gagal mereset status produk.");
      setLoading(false);
    }
  };

  return (
    <div className={styles.root}>
      <div className={styles.toolbar}>
        <div className={styles.tabGroup}>
          {[
            { id: "overview", label: "Ringkasan" },
            { id: "reports", label: "Laporan" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              className={`btn ${tab === t.id ? "btn-primary" : "btn-outline"}`}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className={styles.toolbarRight}>
          <button
            type="button"
            className={`btn btn-outline ${styles.actionBtn}`}
            onClick={async () => {
              setLoading(true);
              try {
                await api.generateReport();
                fetchData();
              } catch (err) {
                console.error(err);
                setLoading(false);
              }
            }}
          >
            <FileText size={14} aria-hidden="true" />
            <span>Buat Laporan</span>
          </button>
          {[7, 14, 30].map((d) => (
            <button
              key={d}
              type="button"
              className={`btn ${days === d ? "btn-primary" : "btn-outline"} ${styles.dayBtn}`}
              onClick={() => {
                setLoading(true);
                setDays(d);
              }}
            >
              {d} hari
            </button>
          ))}
        </div>
      </div>

      {loading ? (
        <>
          <div className={styles.loadingGrid} aria-label="Memuat analitik">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className={`skeleton ${styles.skeletonCard}`} />
            ))}
          </div>
          <div className={`skeleton ${styles.skeletonChart}`} />
        </>
      ) : tab === "overview" ? (
        <AnalyticsOverview
          activity={activity}
          listingStats={listingStats}
          health={health}
          totals={totals}
          failedProducts={failedProducts}
          failedResetError={failedResetError}
          onOpenProducts={onOpenProducts}
          onResetFailed={resetFailedProducts}
          onOpenReports={() => setTab("reports")}
        />
      ) : (
        <AnalyticsReports
          reports={reports}
          expandedReport={expandedReport}
          reportDetails={reportDetails}
          reportLoading={reportLoading}
          reportError={reportError}
          copied={copied}
          onToggleReportDetails={toggleReportDetails}
          onCopyReport={copyReport}
        />
      )}
    </div>
  );
}
