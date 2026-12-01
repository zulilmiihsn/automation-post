import { useCallback, useEffect, useState } from "react";
import { api } from "../services/api";
import ThreadsConversationModal from "./ThreadsConversationModal";
import styles from "./ThreadsModal.module.css";

function safePostUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      /(^|\.)threads\.(com|net)$/i.test(url.hostname) &&
      /^\/@[^/]+\/post\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
      ? url.href
      : "";
  } catch {
    return "";
  }
}
function formatWita(value) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "Tanggal tidak tersedia";
  return `${date.toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "long", timeStyle: "short" })} WITA`;
}

export default function ThreadsSearchModal({ onClose, busy, source = "search" }) {
  const isFeed = source === "feed";
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [query, setQuery] = useState("");
  const [targetType, setTargetType] = useState("home");
  const [target, setTarget] = useState("");
  const [requireAllWords, setRequireAllWords] = useState(true);
  const [buyersOnly, setBuyersOnly] = useState(false);
  const [job, setJob] = useState(null);
  const [conversationUrl, setConversationUrl] = useState("");
  const closeConversation = useCallback(() => setConversationUrl(""), []);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState("");
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [loadingLatest, setLoadingLatest] = useState(true);
  const jobId = job?.id;
  const inProgress = job?.status === "queued" || job?.status === "running";
  const terms = (job?.query || "").toLocaleLowerCase("id-ID").split(/\s+/).filter(Boolean);
  const rows = job?.results || [];
  const buyerCount = rows.filter((row) => row.buyer_signals?.candidate).length;
  const visibleResults = isFeed
    ? rows
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => !buyersOnly || row.buyer_signals?.candidate)
        .sort(
          (a, b) =>
            (b.row.buyer_signals?.score || 0) - (a.row.buyer_signals?.score || 0) ||
            a.index - b.index,
        )
        .map(({ row }) => row)
    : rows.filter(
        (row) =>
          !requireAllWords ||
          terms.every((term) => row.body.toLocaleLowerCase("id-ID").includes(term)),
      );
  useEffect(() => {
    if (conversationUrl) return undefined;
    const previous = document.activeElement;
    const key = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      previous?.focus?.();
    };
  }, [onClose, conversationUrl]);
  useEffect(() => {
    let alive = true;
    api
      .getThreadsAccounts()
      .then((items) => {
        if (!alive) return;
        const valid = items.filter((item) => (item.linked || item.legacy) && item.is_active);
        setAccounts(valid);
        setAccountId(valid[0]?.id || "");
        if (!valid.length) setLoadingLatest(false);
      })
      .catch((err) => {
        if (alive) {
          setError(err.message);
          setLoadingLatest(false);
        }
      })
      .finally(() => {
        if (alive) setLoadingAccounts(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (!accountId) return undefined;
    let alive = true;
    api
      .getLatestThreadsSearch(accountId, source)
      .then((latest) => {
        if (!alive) return;
        setJob(latest);
        if (latest) {
          setQuery(latest.query);
          if (isFeed) {
            setTargetType(latest.target_type || "home");
            setTarget(latest.target || "");
          }
        }
      })
      .catch((err) => {
        if (alive) setError(err.message);
      })
      .finally(() => {
        if (alive) setLoadingLatest(false);
      });
    return () => {
      alive = false;
    };
  }, [accountId, source, isFeed]);
  const refresh = useCallback(async () => {
    if (!jobId) return;
    try {
      setJob(await api.getThreadsSearch(jobId));
      setError("");
    } catch (err) {
      setError(`Status pencarian tidak dapat diperiksa: ${err.message}`);
    }
  }, [jobId]);
  useEffect(() => {
    if (!inProgress) return undefined;
    const timer = setInterval(refresh, 2500);
    return () => clearInterval(timer);
  }, [inProgress, refresh]);
  const search = async (event) => {
    event.preventDefault();
    if (
      !accountId ||
      (!isFeed && !query.trim()) ||
      (isFeed && targetType !== "home" && !target.trim()) ||
      starting ||
      loadingLatest ||
      inProgress ||
      busy
    )
      return;
    setError("");
    setJob(null);
    setStarting(true);
    try {
      const result = await api.startThreadsSearch({
        accountId,
        query: isFeed ? "" : query.trim(),
        source,
        targetType: isFeed ? targetType : "home",
        target: isFeed && targetType !== "home" ? target.trim() : "",
      });
      setJob({ id: result.id, status: "queued", results: [] });
    } catch (err) {
      setError(err.message);
    } finally {
      setStarting(false);
    }
  };
  if (conversationUrl)
    return (
      <ThreadsConversationModal
        initialAccountId={accountId}
        initialPostUrl={conversationUrl}
        onClose={closeConversation}
        busy={busy}
      />
    );
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className={`modal-content ${styles.modal}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="threads-search-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className={styles.header}>
          <div>
            <p className={styles.eyebrow}>THREADS / {isFeed ? "BERANDA" : "PENCARIAN"}</p>
            <h2 id="threads-search-title">{isFeed ? "Baca Threads" : "Cari posting"}</h2>
            <p>
              {isFeed
                ? "Baca beranda, topik, atau profil sambil scroll, maksimal 25 posting, termasuk OCR lokal gambar yang terlihat."
                : "Temukan posting terbaru untuk ditinjau."}{" "}
              Tidak ada like, follow, atau balasan otomatis.
            </p>
          </div>
          <button
            type="button"
            className={styles.close}
            aria-label="Tutup"
            onClick={onClose}
            autoFocus
          >
            ×
          </button>
        </header>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <form className={`${styles.searchForm} ${isFeed ? styles.feedForm : ""}`} onSubmit={search}>
          <label>
            Akun Threads
            <select
              value={accountId}
              onChange={(e) => {
                setLoadingLatest(Boolean(e.target.value));
                setJob(null);
                setAccountId(e.target.value);
              }}
              disabled={inProgress || starting}
            >
              <option value="">Pilih akun</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                  {a.username ? ` (@${a.username})` : ""}
                </option>
              ))}
            </select>
          </label>
          {isFeed && (
            <label>
              Sumber
              <select
                value={targetType}
                onChange={(e) => {
                  setTargetType(e.target.value);
                  setTarget("");
                }}
                disabled={inProgress || starting || loadingLatest}
              >
                <option value="home">Beranda utama</option>
                <option value="topic">Halaman topik</option>
                <option value="profile">Profil seseorang</option>
              </select>
            </label>
          )}
          {isFeed && targetType !== "home" && (
            <label>
              {targetType === "topic" ? "Nama topik" : "Username atau URL profil"}
              <input
                value={target}
                maxLength={100}
                onChange={(e) => setTarget(e.target.value)}
                placeholder={targetType === "topic" ? "Contoh: Berau" : "Contoh: @larisbanar"}
                disabled={inProgress || starting || loadingLatest}
              />
            </label>
          )}
          {!isFeed && (
            <label>
              Kata kunci
              <input
                value={query}
                maxLength={100}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Contoh: cari motor Berau"
                disabled={inProgress || starting || loadingLatest}
              />
            </label>
          )}
          <button
            type="submit"
            className="btn btn-primary"
            disabled={
              !accountId ||
              (!isFeed && !query.trim()) ||
              (isFeed && targetType !== "home" && !target.trim()) ||
              busy ||
              inProgress ||
              starting ||
              loadingLatest
            }
          >
            {starting || inProgress
              ? isFeed
                ? "Membaca…"
                : "Mencari…"
              : isFeed
                ? "Mulai baca"
                : "Cari di Threads"}
          </button>
        </form>
        {!loadingAccounts && !accounts.length && (
          <p className={styles.hint}>
            Belum ada akun Threads. Tambah dan login melalui halaman Akun.
          </p>
        )}
        {accounts.find((account) => account.id === accountId)?.legacy && (
          <p className={styles.hint}>
            Profil lama dipakai; sesi login diperiksa saat pencarian dimulai.
          </p>
        )}
        <section className={styles.history} aria-live="polite">
          <div className={styles.sectionLabel}>
            {isFeed ? "POSTING TERBACA" : "HASIL PENCARIAN"}{" "}
            {job?.status === "completed" && (
              <span>
                {visibleResults.length} dari {job.results.length} terbaca
              </span>
            )}
          </div>
          {!job ? (
            <p className={styles.hint}>
              {isFeed
                ? "Pilih sumber untuk membaca posting yang muncul di Threads."
                : "Masukkan kata kunci untuk mencari posting terbaru."}
            </p>
          ) : inProgress ? (
            <p className={styles.hint}>
              {isFeed
                ? "Membuka halaman Threads, scroll, dan membaca posting yang terlihat…"
                : "Membuka Threads dan membaca hasil yang terlihat…"}
            </p>
          ) : job.status === "failed" ? (
            <p className={styles.error} role="alert">
              Pencarian gagal: {job.error}
            </p>
          ) : (
            <>
              {isFeed && (
                <p className={styles.hint}>
                  Sumber hasil:{" "}
                  {job.target_type === "topic"
                    ? `Topik ${job.target}`
                    : job.target_type === "profile"
                      ? `Profil @${job.target}`
                      : "Beranda utama"}
                </p>
              )}
              <p className={styles.hint}>
                {job.message}{" "}
                {isFeed
                  ? "Penanda calon pembeli berdasarkan kata, bukan kepastian. OCR bisa salah terbaca. Kecocokan model memakai listing aktif saat ini."
                  : "Hasil mengikuti pencarian Threads dan belum tentu merupakan calon pembeli."}{" "}
                Posting tanpa tanggal valid tidak ditampilkan.
              </p>
              {isFeed && job.buyer_warning && (
                <p role="alert" className={styles.error}>
                  {job.buyer_warning}
                </p>
              )}
              {isFeed && (
                <label className={styles.searchFilter}>
                  <input
                    type="checkbox"
                    checked={buyersOnly}
                    onChange={(e) => setBuyersOnly(e.target.checked)}
                  />{" "}
                  Hanya potensi calon pembeli ({buyerCount})
                </label>
              )}
              {!isFeed && (
                <label className={styles.searchFilter}>
                  <input
                    type="checkbox"
                    checked={requireAllWords}
                    onChange={(e) => setRequireAllWords(e.target.checked)}
                  />{" "}
                  Hanya tampilkan teks yang memuat semua kata kunci
                </label>
              )}
              {!job.results.length ? (
                <p className={styles.hint}>
                  Tidak ada hasil dengan teks dan tanggal yang dapat dibaca.
                </p>
              ) : !visibleResults.length ? (
                <p className={styles.hint}>
                  {isFeed
                    ? "Tidak ada potensi yang terdeteksi. Hapus centang untuk melihat semua posting yang terbaca."
                    : "Tidak ada teks yang memuat semua kata. Hapus centang untuk melihat semua hasil yang dibaca Threads."}
                </p>
              ) : (
                visibleResults.map((row) => (
                  <article className={styles.searchResult} key={row.post_url}>
                    <div>
                      <strong>@{row.author}</strong>
                      <span className={styles.historyMeta}>
                        {" "}
                        · <time dateTime={row.published_at}>{formatWita(row.published_at)}</time>
                      </span>
                    </div>
                    {isFeed && row.buyer_signals?.candidate && (
                      <span className={styles.buyerBadge}>Potensi calon pembeli · perlu dicek</span>
                    )}
                    <p className={styles.replyText}>
                      {row.body || "Tidak ada teks posting yang terbaca."}
                    </p>
                    {isFeed && row.buyer_signals?.reasons?.length > 0 && (
                      <div className={styles.buyerSignals}>
                        <span>Petunjuk: {row.buyer_signals.reasons.join(" · ")}</span>
                        {row.buyer_signals.matches.length > 0 && (
                          <span>
                            Listing aktif dengan model sama:{" "}
                            {row.buyer_signals.matches
                              .map((item) => `${item.title} (#${item.id})`)
                              .join(", ")}
                          </span>
                        )}
                      </div>
                    )}
                    {isFeed && row.ocr_status && (
                      <div className={styles.ocrResult}>
                        <strong>Teks dalam gambar · OCR lokal</strong>
                        <p className={styles.replyText}>
                          {row.ocr_status === "ok"
                            ? row.ocr_text
                            : row.ocr_status === "partial"
                              ? `Bagian gambar terlihat: ${row.ocr_text || "tidak ada teks terdeteksi."}`
                              : row.ocr_status === "empty"
                                ? "Tidak ada teks terdeteksi."
                                : row.ocr_status === "not_visible"
                                  ? "Gambar belum cukup terlihat untuk diperiksa."
                                  : row.ocr_status === "unavailable"
                                    ? "OCR Windows tidak tersedia di perangkat ini."
                                    : "OCR gagal; gambar tidak dapat diperiksa."}
                        </p>
                      </div>
                    )}
                    {safePostUrl(row.post_url) && (
                      <div className={styles.replyActions}>
                        <button
                          type="button"
                          className="btn btn-outline"
                          disabled={busy || inProgress}
                          onClick={() => setConversationUrl(row.post_url)}
                        >
                          Baca percakapan
                        </button>
                        <a href={safePostUrl(row.post_url)} target="_blank" rel="noreferrer">
                          Buka posting di Threads
                        </a>
                      </div>
                    )}
                  </article>
                ))
              )}
            </>
          )}
        </section>
      </div>
    </div>
  );
}
