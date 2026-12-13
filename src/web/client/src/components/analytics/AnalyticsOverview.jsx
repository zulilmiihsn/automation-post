import {
  BarChart3,
  TrendingUp,
  Heart,
  MessageCircle,
  Share2,
  Package,
  AlertTriangle,
  CheckCircle,
  XCircle,
} from "lucide-react";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import styles from "../../pages/Analytics.module.css";

const LISTING_STATUS_LABELS = {
  pending: "Pending",
  ready: "Siap",
  posted: "Terposting",
  failed: "Gagal",
};

export default function AnalyticsOverview({
  activity,
  listingStats,
  health,
  totals,
  failedProducts,
  failedResetError,
  onOpenProducts,
  onResetFailed,
  onOpenReports,
}) {
  const rawRate = totals.attempts > 0 ? (totals.successes / totals.attempts) * 100 : null;
  const successRate = rawRate == null ? null : Math.max(0, Math.min(100, Math.round(rawRate)));
  const rateTone =
    successRate == null
      ? { color: "#a1a1aa", Icon: BarChart3 }
      : successRate >= 80
        ? { color: "#4ade80", Icon: CheckCircle }
        : successRate >= 50
          ? { color: "#fbbf24", Icon: AlertTriangle }
          : { color: "#ef4444", Icon: XCircle };

  const hasOperationalFailure = totals.errors > 0 || (health && !health.healthy);
  const hasFailure = hasOperationalFailure || failedProducts > 0;
  const bannerClass = hasOperationalFailure
    ? styles.alertDanger
    : failedProducts > 0
      ? styles.alertWarning
      : styles.alertSuccess;

  const seriesMeta = [
    { key: "posts", label: "Post", color: "#38bdf8", active: totals.posts > 0 },
    { key: "likes", label: "Like", color: "#f59e0b", active: totals.likes > 0 },
    { key: "comments", label: "Komentar", color: "#34d399", active: totals.comments > 0 },
  ];
  const activeSeries = seriesMeta.filter((s) => s.active);

  const statCards = [
    { label: "Total Post", value: totals.posts, icon: Package, color: "#38bdf8" },
    { label: "Like Diberikan", value: totals.likes, icon: Heart, color: "#f59e0b" },
    { label: "Komentar", value: totals.comments, icon: MessageCircle, color: "#34d399" },
    { label: "Share", value: totals.shares, icon: Share2, color: "#60a5fa" },
    { label: "Balasan Chat", value: totals.chats, icon: TrendingUp, color: "#fbbf24" },
    {
      label: "Tingkat Keberhasilan",
      value: successRate == null ? "—" : `${successRate}%`,
      icon: rateTone.Icon,
      color: rateTone.color,
    },
  ];

  return (
    <>
      <div className="analytics-stats">
        {statCards.map((card) => {
          const Icon = card.icon;
          return (
            <div key={card.label} className={styles.statCard}>
              <div className={styles.statIcon} style={{ background: `${card.color}18` }}>
                <Icon size={20} color={card.color} aria-hidden="true" />
              </div>
              <div>
                <div className={styles.statValue}>{card.value}</div>
                <div className={styles.statLabel}>{card.label}</div>
              </div>
            </div>
          );
        })}
      </div>

      {hasFailure && (
        <div className={`${styles.alertBanner} ${bannerClass}`}>
          {hasOperationalFailure ? (
            <XCircle size={18} className={`${styles.alertIcon} ${styles.toneDanger}`} />
          ) : (
            <AlertTriangle size={18} className={`${styles.alertIcon} ${styles.toneWarning}`} />
          )}
          <div className={styles.alertBody}>
            {totals.errors > 0 && (
              <span>
                <strong>{totals.errors}</strong> aksi gagal
              </span>
            )}
            {failedProducts > 0 && (
              <span>
                <strong>{failedProducts}</strong> produk masih berstatus gagal
              </span>
            )}
            {health && !health.healthy && (
              <span>
                Sistem: <strong className={styles.toneDanger}>peringatan</strong>
              </span>
            )}
          </div>
          {failedProducts > 0 && (
            <span className={styles.alertNote}>
              Status katalog tersimpan dari percobaan sebelumnya; bukan kegagalan sesi terbaru.
            </span>
          )}
          <div className={styles.alertActions}>
            {failedProducts > 0 && (
              <>
                <button
                  type="button"
                  className={`btn btn-outline ${styles.actionBtn}`}
                  onClick={onOpenProducts}
                >
                  Periksa Produk
                </button>
                <button
                  type="button"
                  className={`btn btn-outline ${styles.actionBtn} ${styles.warnOutlineBtn}`}
                  onClick={onResetFailed}
                >
                  Tandai Siap
                </button>
              </>
            )}
            {totals.errors > 0 && (
              <button
                type="button"
                className={`btn btn-outline ${styles.actionBtn}`}
                onClick={onOpenReports}
              >
                Lihat Laporan
              </button>
            )}
          </div>
          {failedResetError && (
            <span role="alert" className={styles.alertError}>
              {failedResetError}
            </span>
          )}
        </div>
      )}

      <div className={styles.card}>
        <h3 className={styles.cardHeading}>
          <BarChart3 size={16} aria-hidden="true" />
          <span>Aktivitas Harian</span>
        </h3>
        <div className={styles.legendRow}>
          {activeSeries.map((s) => (
            <span key={s.key} className={styles.legendItem}>
              <span className={styles.legendDot} style={{ background: s.color }} />
              {s.label}
            </span>
          ))}
          {activeSeries.length === 0 && <span>Belum ada aktivitas di periode ini.</span>}
        </div>
        {activity.length > 0 ? (
          <ResponsiveContainer width="100%" height={280}>
            <LineChart data={activity}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="date" tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
              <YAxis tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
              <Tooltip
                contentStyle={{
                  background: "var(--card)",
                  border: "1px solid var(--border)",
                  borderRadius: "8px",
                }}
                labelStyle={{ color: "var(--text)" }}
                formatter={(value, name) => [
                  value,
                  seriesMeta.find((s) => s.key === name)?.label || name,
                ]}
              />
              {activeSeries.map((s) => (
                <Line
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  name={s.key}
                  stroke={s.color}
                  strokeWidth={2}
                  dot={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        ) : (
          <div className={styles.chartEmpty}>Belum ada data aktivitas</div>
        )}
      </div>

      <div className={styles.twoColGrid}>
        <div className={styles.card}>
          <h3 className={styles.cardHeading}>Status Produk</h3>
          {listingStats.length > 0 ? (
            <div className={styles.kvList}>
              {listingStats.slice(0, 8).map((ls, i) => (
                <div key={i} className={styles.kvRow}>
                  <span className={styles.kvLabel}>
                    {LISTING_STATUS_LABELS[ls.status] || ls.status}
                  </span>
                  <span className={styles.kvValue}>{ls.count || 0} produk</span>
                </div>
              ))}
            </div>
          ) : (
            <div className={styles.mutedText}>Belum ada data listing</div>
          )}
        </div>

        <div className={styles.card}>
          <h3 className={styles.cardHeading}>Kesehatan Sistem</h3>
          {health ? (
            <div className={styles.kvList}>
              <div className={styles.kvRow}>
                <span className={styles.kvLabel}>Status</span>
                <span className={health.healthy ? styles.statusHealthy : styles.statusDanger}>
                  {health.healthy ? "Sehat" : "Peringatan"}
                </span>
              </div>
              <div className={styles.kvRow}>
                <span className={styles.kvLabel}>Memori (RSS)</span>
                <span className={styles.kvValue}>
                  {health.memory ? `${health.memory.rssMB || 0}MB` : "N/A"}
                </span>
              </div>
              <div className={styles.kvRow}>
                <span className={styles.kvLabel}>Uptime</span>
                <span className={styles.kvValue}>
                  {health.uptime ? `${Math.round(health.uptime / 60)}mnt` : "N/A"}
                </span>
              </div>
              {health.circuitBreakers &&
                Object.entries(health.circuitBreakers).map(([name, cb]) => (
                  <div key={name} className={styles.kvRow}>
                    <span className={styles.kvLabel}>CB: {name}</span>
                    <span
                      className={`${styles.cbBadge} ${
                        cb.state === "CLOSED"
                          ? styles.cbClosed
                          : cb.state === "OPEN"
                            ? styles.cbOpen
                            : styles.cbHalf
                      }`}
                    >
                      {cb.state}
                    </span>
                  </div>
                ))}
              {health.recentEvents && health.recentEvents.length > 0 && (
                <div className={styles.eventsBlock}>
                  <div className={styles.eventsTitle}>Event Terakhir</div>
                  {health.recentEvents.slice(0, 3).map((ev, i) => (
                    <div key={i} className={styles.eventLine}>
                      <AlertTriangle size={11} aria-hidden="true" />
                      <span>
                        {ev.event_type}: {ev.details || ""}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div className={styles.mutedText}>Data kesehatan tidak tersedia</div>
          )}
        </div>
      </div>
    </>
  );
}
