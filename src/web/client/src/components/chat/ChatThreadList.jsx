import { MessageSquare } from "lucide-react";
import styles from "../../pages/ChatDashboard.module.css";

export default function ChatThreadList({
  threads,
  loading,
  query,
  onQueryChange,
  activeKey,
  disabled,
  onSelectThread,
}) {
  return (
    <section className={`${styles.panel} ${styles.threadPanel}`} aria-label="Daftar thread">
      <div className={styles.threadHeader}>
        <div className={styles.panelTitle}>
          <MessageSquare size={15} aria-hidden="true" /> Daftar Chat
        </div>
        <span className={styles.threadCount}>{threads.length}</span>
      </div>
      <div className={styles.searchWrap}>
        <input
          type="search"
          className={styles.searchInput}
          value={query}
          onChange={(e) => onQueryChange(e.target.value)}
          placeholder="Cari pembeli / produk..."
          aria-label="Cari thread"
        />
      </div>
      <div className={styles.threadList}>
        {threads.length === 0 ? (
          <div className={styles.threadEmpty}>
            {loading ? "Memuat chat..." : "Belum ada chat. Klik Ambil Chat Terbaru."}
          </div>
        ) : null}
        {threads.map((t) => (
          <button
            type="button"
            key={t.key}
            className={`${styles.threadItem} ${activeKey === t.key ? styles.threadItemActive : ""}`}
            onClick={() => {
              if (!disabled) onSelectThread(t.key);
            }}
            disabled={disabled}
          >
            <div className={styles.threadTop}>
              <span className={styles.threadBuyer}>{t.buyer}</span>
              <span className={styles.threadTopic}>· {t.topic}</span>
            </div>
            <div className={styles.threadPreview}>{t.last_message || "Belum ada pesan"}</div>
          </button>
        ))}
      </div>
    </section>
  );
}
