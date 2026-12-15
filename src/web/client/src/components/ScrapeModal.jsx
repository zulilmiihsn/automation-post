import { Activity } from "lucide-react";
import Modal from "./ui/Modal";
import styles from "./ActionModal.module.css";

export default function ScrapeModal({
  show,
  onClose,
  isScraping,
  scrapeUrl,
  onScrapeUrlChange,
  scrapeLogs,
  scrapeTermRef,
  onScrape,
}) {
  return (
    <Modal
      open={show}
      onClose={onClose}
      dismissible={!isScraping}
      size="md"
      title="Ambil Produk dari Facebook"
      description="Ekstrak detail dan foto produk otomatis dari link postingan FB."
      footer={
        <>
          <button type="button" className="btn btn-outline" onClick={onClose} disabled={isScraping}>
            Batal
          </button>
          <button
            type="button"
            className="btn btn-success"
            onClick={onScrape}
            disabled={isScraping || !scrapeUrl}
          >
            {isScraping ? "Memproses..." : "Mulai Ekstrak"}
          </button>
        </>
      }
    >
      <div className={styles.field}>
        <label htmlFor="scrape-url-input" className={styles.label}>
          URL Postingan
        </label>
        <input
          id="scrape-url-input"
          type="text"
          className={styles.input}
          placeholder="https://www.facebook.com/..."
          value={scrapeUrl}
          onChange={(e) => onScrapeUrlChange(e.target.value)}
          disabled={isScraping}
        />
      </div>

      {(isScraping || scrapeLogs.length > 0) && (
        <div className={styles.terminalWrap}>
          <div className={styles.terminalHeader}>
            <Activity size={12} aria-hidden="true" />
            <span>SCRAPE TERMINAL</span>
          </div>
          <div ref={scrapeTermRef} className={styles.terminalBody}>
            {scrapeLogs.map((log, idx) => {
              const toneClass =
                log.type === "error"
                  ? styles.logError
                  : log.type === "success"
                    ? styles.logSuccess
                    : log.type === "system"
                      ? styles.logSystem
                      : "";
              return (
                <div key={idx} className={`${styles.logLine} ${toneClass}`}>
                  {log.msg}
                </div>
              );
            })}
            {isScraping && (
              <div className={styles.spinnerRow}>
                <div className={`spin ${styles.spinner}`} />
                <span>Memuat...</span>
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
