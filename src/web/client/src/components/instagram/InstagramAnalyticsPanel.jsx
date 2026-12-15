import { Activity, ExternalLink, Heart, Image, MessageCircle, MessageSquare } from "lucide-react";
import { api } from "../../services/api";
import { channelStatusTone, formatChannelStatus } from "../../utils/channelStatus";

export default function InstagramAnalyticsPanel({
  analytics,
  posts,
  threads,
  busy,
  unavailable,
  run,
  styles,
}) {
  const totals = analytics?.totals || { likes: 0, comments: 0 };
  const recentMetrics = Array.isArray(analytics?.metrics) ? analytics.metrics.slice(0, 10) : [];
  const permalinkPosts = posts.filter((post) => post.post_url).slice(0, 10);

  return (
    <div className={styles.stack}>
      <div className={styles.stats}>
        <div className={styles.statTile}>
          <span className={styles.statLabel}>
            <Heart size={14} aria-hidden="true" /> Like
          </span>
          <strong>{totals.likes ?? 0}</strong>
        </div>
        <div className={styles.statTile}>
          <span className={styles.statLabel}>
            <MessageCircle size={14} aria-hidden="true" /> Komentar
          </span>
          <strong>{totals.comments ?? 0}</strong>
        </div>
        <div className={styles.statTile}>
          <span className={styles.statLabel}>
            <Image size={14} aria-hidden="true" /> Postingan
          </span>
          <strong>{posts.length}</strong>
        </div>
        <div className={styles.statTile}>
          <span className={styles.statLabel}>
            <MessageSquare size={14} aria-hidden="true" /> DM
          </span>
          <strong>{threads.length}</strong>
        </div>
      </div>

      <div className={styles.grid}>
        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <h3>Ambil Statistik</h3>
            <span className={styles.charBadge}>{permalinkPosts.length}</span>
          </div>
          {permalinkPosts.length === 0 ? (
            <p className={styles.empty}>Belum ada postingan yang punya link.</p>
          ) : (
            <ul className={styles.list}>
              {permalinkPosts.map((post) => (
                <li key={post.id}>
                  <span className={styles.statusPill} data-tone={channelStatusTone(post.status)}>
                    {formatChannelStatus(post.status)}
                  </span>
                  <a href={post.post_url} target="_blank" rel="noreferrer">
                    #{post.listing_id} <ExternalLink size={12} aria-hidden="true" />
                  </a>
                  <button
                    type="button"
                    className={styles.pushRight}
                    disabled={busy || unavailable}
                    onClick={() =>
                      run(
                        () =>
                          api.captureInstagramMetrics({
                            accountId: post.account_id,
                            postId: post.id,
                          }),
                        (result) =>
                          `Statistik tersimpan: ${result.metrics.likes} like, ${result.metrics.comments} komentar.`,
                      )
                    }
                  >
                    <Activity size={13} aria-hidden="true" /> Ambil Statistik
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className={styles.card}>
          <div className={styles.cardHeader}>
            <h3>Statistik Terbaru</h3>
            <span className={styles.charBadge}>{recentMetrics.length}</span>
          </div>
          {recentMetrics.length === 0 ? (
            <p className={styles.empty}>Belum ada data statistik tersimpan.</p>
          ) : (
            <ul className={styles.list}>
              {recentMetrics.map((row) => (
                <li key={row.id}>
                  {row.post_url ? (
                    <a href={row.post_url} target="_blank" rel="noreferrer">
                      <strong>#{row.listing_id || row.post_id}</strong>
                      <ExternalLink size={12} aria-hidden="true" />
                    </a>
                  ) : (
                    <strong>#{row.listing_id || row.post_id}</strong>
                  )}
                  <span className={styles.metricCount}>
                    <Heart size={12} aria-hidden="true" /> {row.likes ?? 0}
                  </span>
                  <span className={styles.metricCount}>
                    <MessageCircle size={12} aria-hidden="true" /> {row.comments ?? 0}
                  </span>
                  {row.captured_at && <span className={styles.pushRight}>{row.captured_at}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
