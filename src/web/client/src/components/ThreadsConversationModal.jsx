import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../services/api";
import styles from "./ThreadsModal.module.css";

function safeUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      /^(?:www\.)?threads\.(?:com|net)$/i.test(u.hostname) &&
      /^\/@[^/]+\/post\/[A-Za-z0-9_-]+\/?$/.test(u.pathname)
      ? u.href
      : "";
  } catch {
    return "";
  }
}
function wita(value) {
  const d = new Date(value);
  return Number.isFinite(d.getTime())
    ? `${d.toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "long", timeStyle: "short" })} WITA`
    : "Tanggal tidak terbaca";
}

export default function ThreadsConversationModal({
  onClose,
  initialAccountId = "",
  initialPostUrl = "",
  busy = false,
}) {
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [url, setUrl] = useState(initialPostUrl);
  const [job, setJob] = useState(null);
  const [buyersOnly, setBuyersOnly] = useState(false);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [loadingLatest, setLoadingLatest] = useState(!initialPostUrl);
  const [starting, setStarting] = useState(Boolean(initialPostUrl));
  const autoStarted = useRef(false);
  const [error, setError] = useState("");
  const jobId = job?.id;
  const running = job?.status === "queued" || job?.status === "running";
  useEffect(() => {
    const previous = document.activeElement;
    const key = (e) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("keydown", key);
      previous?.focus?.();
    };
  }, [onClose]);
  useEffect(() => {
    let live = true;
    api
      .getThreadsAccounts()
      .then((items) => {
        if (!live) return;
        const valid = items.filter((a) => a.linked && a.is_active);
        setAccounts(valid);
        const selected = initialAccountId
          ? valid.some((a) => a.id === initialAccountId)
            ? initialAccountId
            : ""
          : valid[0]?.id || "";
        setAccountId(selected);
        if (!selected) {
          setLoadingLatest(false);
          setStarting(false);
          if (initialAccountId)
            setError("Akun Threads yang dipilih tidak tersedia atau belum login.");
        }
      })
      .catch((e) => {
        if (live) {
          setError(e.message);
          setLoadingLatest(false);
          setStarting(false);
        }
      })
      .finally(() => {
        if (live) setLoadingAccounts(false);
      });
    return () => {
      live = false;
    };
  }, [initialAccountId]);
  useEffect(() => {
    if (!accountId || initialPostUrl) return undefined;
    let live = true;
    api
      .getLatestThreadsSearch(accountId, "conversation")
      .then((latest) => {
        if (!live) return;
        if (latest && (!initialPostUrl || latest.target === initialPostUrl)) {
          setJob(latest);
          if (!initialPostUrl) setUrl(latest.target);
        }
      })
      .catch((e) => {
        if (live) setError(e.message);
      })
      .finally(() => {
        if (live) setLoadingLatest(false);
      });
    return () => {
      live = false;
    };
  }, [accountId, initialPostUrl]);
  useEffect(() => {
    if (!initialPostUrl || !accountId || loadingAccounts || autoStarted.current) return;
    autoStarted.current = true;
    api
      .startThreadsSearch({
        accountId,
        source: "conversation",
        targetType: "post",
        target: initialPostUrl,
      })
      .then((data) => setJob({ id: data.id, status: "queued", results: [] }))
      .catch((err) => setError(err.message))
      .finally(() => setStarting(false));
  }, [initialPostUrl, accountId, loadingAccounts]);
  const refresh = useCallback(async () => {
    if (!jobId) return;
    try {
      setJob(await api.getThreadsSearch(jobId));
      setError("");
    } catch (e) {
      setError(`Status belum dapat diperiksa: ${e.message}`);
    }
  }, [jobId]);
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(refresh, 2500);
    return () => clearInterval(timer);
  }, [running, refresh]);
  const start = async (e) => {
    e.preventDefault();
    if (
      !accountId ||
      !safeUrl(url) ||
      loadingAccounts ||
      loadingLatest ||
      starting ||
      running ||
      busy
    )
      return;
    setStarting(true);
    setError("");
    setJob(null);
    try {
      const data = await api.startThreadsSearch({
        accountId,
        source: "conversation",
        targetType: "post",
        target: url.trim(),
      });
      setJob({ id: data.id, status: "queued", results: [] });
    } catch (err) {
      setError(err.message);
    } finally {
      setStarting(false);
    }
  };
  const items = job?.results || [];
  const candidates = items.filter((item) => item.kind === "reply" && item.buyer_signals?.candidate);
  const contextUrls = new Set(candidates.map((item) => item.branch_key).filter(Boolean));
  const visibleItems = buyersOnly
    ? items.filter(
        (item) =>
          item.kind === "root" ||
          item.kind === "quote" ||
          item.buyer_signals?.candidate ||
          contextUrls.has(item.post_url),
      )
    : items;
  const known = new Set(visibleItems.map((item) => item.post_url));
  const modalNode = (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className={`modal-content ${styles.modal}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="conversation-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className={styles.header}>
          <div>
            <p className={styles.eyebrow}>THREADS / PERCAKAPAN</p>
            <h2 id="conversation-title">Baca percakapan</h2>
            <p>
              Buka posting, scroll, dan buka tombol balasan yang terlihat. Hanya membaca, tanpa like
              atau balasan otomatis.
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
        <form className={styles.conversationForm} onSubmit={start}>
          <label>
            Akun Threads
            <select
              value={accountId}
              onChange={(e) => {
                setLoadingLatest(!initialPostUrl && Boolean(e.target.value));
                setJob(null);
                setAccountId(e.target.value);
              }}
              disabled={starting || running}
            >
              <option value="">Pilih akun</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            URL posting Threads
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://www.threads.com/@akun/post/..."
              maxLength={2048}
              disabled={starting || running}
            />
          </label>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={
              !accountId ||
              !safeUrl(url) ||
              loadingAccounts ||
              loadingLatest ||
              starting ||
              running ||
              busy
            }
          >
            {starting || running ? "Membaca…" : "Baca percakapan"}
          </button>
        </form>
        <section className={styles.history} aria-live="polite">
          <div className={styles.sectionLabel}>
            PERCAKAPAN {job?.status === "completed" && <span>{items.length} posting terbaca</span>}
          </div>
          {!job ? (
            <p className={styles.hint}>
              {starting ? "Memulai pembacaan…" : "Masukkan URL posting dan mulai membaca."}
            </p>
          ) : running ? (
            <p className={styles.hint}>
              Membuka posting, scroll, dan membaca balasan yang dapat dibuka…
            </p>
          ) : job.status === "failed" ? (
            <p role="alert" className={styles.error}>
              Pembacaan gagal: {job.error}
            </p>
          ) : (
            <>
              <p className={styles.hint}>
                {job.message} Balasan tersembunyi, teks terpotong, atau bagian yang tidak dimuat
                mungkin tidak tercakup. Ini bukan jaminan seluruh percakapan terbaca.
              </p>
              <p className={styles.hint}>
                Indentasi menunjukkan posting yang muncul dalam satu cabang tampilan, bukan bukti
                siapa membalas siapa secara langsung. Penanda calon pembeli hanya berdasarkan kata
                dan perlu diperiksa; OCR gambar belum dipakai di percakapan.
              </p>
              {job.buyer_warning && (
                <p role="alert" className={styles.error}>
                  {job.buyer_warning}
                </p>
              )}
              <label className={styles.searchFilter}>
                <input
                  type="checkbox"
                  checked={buyersOnly}
                  onChange={(e) => setBuyersOnly(e.target.checked)}
                />{" "}
                Hanya potensi calon pembeli dan konteksnya ({candidates.length})
              </label>
              {buyersOnly && !candidates.length && (
                <p className={styles.hint}>
                  Tidak ada potensi calon pembeli yang terdeteksi dalam balasan yang terbaca. Hapus
                  centang untuk melihat semua balasan.
                </p>
              )}
              {visibleItems.map((row) => {
                const grouped =
                  row.kind === "reply" &&
                  row.branch_key &&
                  row.branch_key !== row.post_url &&
                  known.has(row.branch_key);
                return (
                  <article
                    key={row.post_url}
                    className={`${styles.searchResult} ${grouped ? styles.conversationGrouped : ""}`}
                  >
                    <div className={styles.eyebrow}>
                      {row.kind === "root"
                        ? "POSTING UTAMA"
                        : row.kind === "quote"
                          ? "POSTING DIKUTIP"
                          : grouped
                            ? "DALAM CABANG YANG SAMA · HUBUNGAN BELUM PASTI"
                            : "BALASAN TERLIHAT"}
                    </div>
                    <div>
                      <strong>@{row.author}</strong>
                      <span className={styles.historyMeta}>
                        {" "}
                        · <time dateTime={row.published_at}>{wita(row.published_at)}</time>
                      </span>
                    </div>
                    {row.kind === "reply" && row.buyer_signals?.candidate && (
                      <span className={styles.buyerBadge}>Potensi calon pembeli · perlu dicek</span>
                    )}
                    <p className={styles.replyText}>
                      {row.body || "Teks tidak dapat dibaca dari tampilan ini."}
                    </p>
                    {row.kind === "reply" && row.buyer_signals?.reasons?.length > 0 && (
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
                    {safeUrl(row.post_url) && (
                      <a href={safeUrl(row.post_url)} target="_blank" rel="noreferrer">
                        Buka posting di Threads
                      </a>
                    )}
                  </article>
                );
              })}
            </>
          )}
        </section>
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
