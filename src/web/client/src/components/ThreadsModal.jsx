import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../services/api";
import { useConfirm } from "./ConfirmContext";
import ThreadsReplies from "./ThreadsReplies";
import styles from "./ThreadsModal.module.css";

const labels = {
  published: "Terbit",
  unverified: "Perlu diperiksa",
  failed: "Gagal",
  posting: "Sedang diproses",
  skipped: "Dilewati",
  scheduled: "Terjadwal",
  running: "Berjalan",
  missed: "Terlewat",
  cancelled: "Dibatalkan",
};
const formatWita = (value) =>
  new Date(`${value.replace(" ", "T")}Z`).toLocaleString("id-ID", {
    timeZone: "Asia/Makassar",
    dateStyle: "medium",
    timeStyle: "short",
  }) + " WITA";

function safePostUrl(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol === "https:" &&
      /(^|\.)threads\.(com|net)$/i.test(url.hostname) &&
      /^\/@[^/]+\/post\/[^/]+\/?$/.test(url.pathname)
    )
      return url.href;
  } catch {
    /* Invalid or absent URL. */
  }
  return "";
}

export default function ThreadsModal({
  listings = [],
  selectedIds = [],
  onClose = null,
  busy = false,
  inline = false,
  automation = null,
}) {
  const confirm = useConfirm();
  const active = listings.filter((listing) => listing.isActive !== false);
  const [accountId, setAccountId] = useState("");
  const [accounts, setAccounts] = useState([]);
  const [listingId, setListingId] = useState(
    String(active.find((item) => selectedIds.includes(item.id))?.id || active[0]?.id || ""),
  );
  const [topic, setTopic] = useState("");
  const [preview, setPreview] = useState(null);
  const [previewLoading, setPreviewLoading] = useState(Boolean(active.length));
  const [history, setHistory] = useState([]);
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [starting, setStarting] = useState(false);
  const [runPending, setRunPending] = useState(false);
  const prevAutomationStatusRef = useRef(automation?.status);
  const effectiveBusy =
    busy || (automation ? !automation.ready || Boolean(automation.status?.isAnyRunning) : false);
  const [resolveId, setResolveId] = useState(null);
  const [repliesPostId, setRepliesPostId] = useState(null);
  const [postUrl, setPostUrl] = useState("");
  const [resolving, setResolving] = useState(false);
  const [notice, setNotice] = useState("");
  const [scheduledLocal, setScheduledLocal] = useState("");
  const [schedules, setSchedules] = useState([]);
  const [scheduleError, setScheduleError] = useState("");
  const [savingSchedule, setSavingSchedule] = useState(false);
  const visibleSchedules = schedules.filter((row) => row.account_id === accountId);
  const visibleHistory = history.filter((row) => row.account_id === accountId);

  useEffect(() => {
    if (inline || !onClose) return undefined;
    const previous = document.activeElement;
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      previous?.focus?.();
    };
  }, [inline, onClose]);

  useEffect(() => {
    let activeRequest = true;
    api
      .getThreadsAccounts()
      .then((items) => {
        if (!activeRequest) return;
        const linked = items.filter((item) => item.linked && item.is_active);
        setAccounts(linked);
        setAccountId(linked[0]?.id || "");
      })
      .catch((err) => {
        if (activeRequest) setError(err.message);
      });
    return () => {
      activeRequest = false;
    };
  }, []);

  useEffect(() => {
    if (!listingId) return;
    let activeRequest = true;
    api
      .getThreadsPreview(listingId)
      .then((value) => {
        if (activeRequest) setPreview(value);
      })
      .catch((err) => {
        if (activeRequest) setError(err.message);
      })
      .finally(() => {
        if (activeRequest) setPreviewLoading(false);
      });
    return () => {
      activeRequest = false;
    };
  }, [listingId]);

  const refreshHistory = useCallback(async () => {
    if (!accountId) return;
    try {
      const rows = await api.getThreadsPosts(accountId);
      setHistory(rows);
      setHistoryError("");
    } catch (err) {
      setHistoryError(err.message);
    }
  }, [accountId]);

  const refreshSchedules = useCallback(async () => {
    if (!accountId) return;
    try {
      setSchedules(await api.getThreadsSchedules(accountId));
      setScheduleError("");
    } catch (err) {
      setScheduleError(err.message);
    }
  }, [accountId]);

  useEffect(() => {
    Promise.resolve().then(refreshHistory);
    Promise.resolve().then(refreshSchedules);
    const timer = setInterval(async () => {
      await Promise.all([refreshHistory(), refreshSchedules()]);
    }, 3000);
    return () => clearInterval(timer);
  }, [refreshHistory, refreshSchedules]);

  useEffect(() => {
    const prevStatus = prevAutomationStatusRef.current;
    prevAutomationStatusRef.current = automation?.status;
    if (!runPending) return undefined;
    if (
      automation?.ready &&
      automation.status !== prevStatus &&
      !automation.status?.isRunningThreads
    ) {
      Promise.resolve().then(() => setRunPending(false));
    }
    return undefined;
  }, [runPending, automation?.ready, automation?.status]);

  const submit = async () => {
    if (!preview || !preview.imageUrl || !accountId || starting || runPending || effectiveBusy)
      return;
    if (
      !(await confirm(
        `Publikasikan "${preview.title}" ke akun yang dipilih${topic.trim() ? ` dengan topik ${topic.trim()}` : " tanpa topik"}, beserta balasan promosi otomatis?`,
      ))
    )
      return;
    setStarting(true);
    setError("");
    setNotice("");
    try {
      const result = await api.runThreads({
        accountId,
        listingIds: [Number(listingId)],
        limit: 1,
        topic: topic.trim(),
      });
      setRunPending(true);
      automation?.refresh?.();
      setNotice(result.message || "Posting dimulai. Hasil akan muncul di riwayat.");
      window.dispatchEvent(new Event("autopost:open-console"));
      await refreshHistory();
    } catch (err) {
      setError(err.message);
    } finally {
      setStarting(false);
    }
  };

  const schedulePost = async () => {
    if (
      !accountId ||
      !preview?.imageUrl ||
      !preview.previewHash ||
      !scheduledLocal ||
      savingSchedule
    )
      return;
    if (
      !(await confirm(
        `Jadwalkan "${preview.title}" pada ${scheduledLocal.replace("T", " ")} WITA beserta balasan promosi otomatis? Aplikasi harus berjalan; jadwal yang terlewat atau saat proses lain berjalan tidak dikirim otomatis.`,
      ))
    )
      return;
    setSavingSchedule(true);
    setError("");
    setNotice("");
    try {
      await api.createThreadsSchedule({
        accountId,
        listingId: Number(listingId),
        topic: topic.trim(),
        scheduledLocal,
        previewHash: preview.previewHash,
      });
      setScheduledLocal("");
      setNotice("Jadwal tersimpan. Pastikan aplikasi tetap berjalan pada waktu yang dipilih.");
      await refreshSchedules();
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingSchedule(false);
    }
  };

  const cancelSchedule = async (row) => {
    if (!(await confirm(`Batalkan jadwal listing #${row.listing_id}?`))) return;
    setSavingSchedule(true);
    setError("");
    try {
      await api.cancelThreadsSchedule(row.id);
      await refreshSchedules();
    } catch (err) {
      setError(err.message);
    } finally {
      setSavingSchedule(false);
    }
  };

  const resolve = async (row, status) => {
    const url = status === "published" ? safePostUrl(postUrl) : null;
    if (status === "published" && !url) {
      setError("Masukkan URL posting Threads yang valid.");
      return;
    }
    const message =
      status === "published"
        ? "Pastikan URL ini benar-benar posting untuk listing tersebut. Tandai sebagai terbit?"
        : "Pastikan posting ini TIDAK tayang di Threads. Menandai gagal mengizinkan percobaan ulang. Lanjutkan?";
    if (!(await confirm(message))) return;
    setResolving(true);
    setError("");
    try {
      await api.resolveThreadsPost(row.id, { status, postUrl: url });
      setResolveId(null);
      setPostUrl("");
      await Promise.all([refreshHistory(), refreshSchedules()]);
    } catch (err) {
      setError(err.message);
    } finally {
      setResolving(false);
    }
  };

  const activeAccount = accounts.find((item) => item.id === accountId) || null;

  const scheduleSection = (
    <section className={inline ? styles.inlineCard : styles.history}>
      <div className={styles.sectionLabel}>
        JADWAL POSTING (WITA){" "}
        <button type="button" onClick={refreshSchedules}>
          Muat ulang
        </button>
      </div>
      {scheduleError && (
        <p className={styles.error} role="alert">
          {scheduleError}
        </p>
      )}
      {!visibleSchedules.length ? (
        <p className={styles.hint}>Belum ada jadwal untuk akun ini.</p>
      ) : (
        visibleSchedules.map((row) => (
          <div key={row.id} className={styles.historyRow}>
            <div>
              <strong>Produk #{row.listing_id}</strong>
              <span className={styles.historyMeta}>
                {" "}
                · {formatWita(row.scheduled_at)} · {labels[row.status] || row.status}
                {row.topic ? ` · ${row.topic}` : ""}
              </span>
              {row.error && <p className={styles.hint}>{row.error}</p>}
              {safePostUrl(row.post_url) && (
                <a href={safePostUrl(row.post_url)} target="_blank" rel="noreferrer">
                  Buka posting
                </a>
              )}
            </div>
            {row.status === "scheduled" && (
              <button
                className={styles.action}
                type="button"
                disabled={savingSchedule}
                onClick={() => cancelSchedule(row)}
              >
                Batalkan
              </button>
            )}
          </div>
        ))
      )}
    </section>
  );

  const historySection = (
    <section className={inline ? styles.inlineCard : styles.history}>
      <div className={styles.sectionLabel}>
        RIWAYAT POSTING{" "}
        <button type="button" onClick={refreshHistory}>
          Muat ulang
        </button>
      </div>
      {historyError && (
        <p className={styles.error} role="alert">
          {historyError}
        </p>
      )}
      {!visibleHistory.length ? (
        <p className={styles.hint}>Belum ada riwayat untuk akun ini.</p>
      ) : (
        visibleHistory.map((row) => (
          <div key={row.id} className={styles.historyRow}>
            <div>
              <strong>Produk #{row.listing_id ?? "—"}</strong>
              <span className={styles.historyMeta}>
                {" "}
                {labels[row.status] || row.status} · {row.posted_at || row.attempted_at}
              </span>
              {row.error && <p className={styles.hint}>{row.error}</p>}
              {safePostUrl(row.post_url) && (
                <a href={safePostUrl(row.post_url)} target="_blank" rel="noreferrer">
                  Buka posting
                </a>
              )}
            </div>
            {row.status === "published" && safePostUrl(row.post_url) && (
              <button
                type="button"
                className={styles.action}
                onClick={() => setRepliesPostId(repliesPostId === row.id ? null : row.id)}
              >
                {repliesPostId === row.id ? "Tutup balasan" : "Lihat balasan"}
              </button>
            )}
            {repliesPostId === row.id && row.status === "published" && (
              <ThreadsReplies
                postId={row.id}
                title={
                  listings.find((item) => Number(item.id) === Number(row.listing_id))?.title || ""
                }
                busy={effectiveBusy || runPending}
                automation={automation}
              />
            )}
            {row.status === "unverified" && (
              <div>
                <button
                  type="button"
                  className={styles.action}
                  onClick={() => {
                    setResolveId(resolveId === row.id ? null : row.id);
                    setPostUrl(row.post_url || "");
                  }}
                >
                  Periksa status
                </button>
                {resolveId === row.id && (
                  <div className={styles.resolve}>
                    <p className={styles.hint}>
                      Periksa profil Threads terlebih dahulu. Jangan tandai gagal jika posting
                      mungkin sudah tayang.
                    </p>
                    <label>
                      URL posting jika sudah tayang
                      <input
                        value={postUrl}
                        onChange={(e) => setPostUrl(e.target.value)}
                        placeholder="https://www.threads.com/@.../post/..."
                      />
                    </label>
                    <div className={styles.resolveActions}>
                      <button
                        type="button"
                        disabled={resolving || effectiveBusy || runPending}
                        onClick={() => resolve(row, "published")}
                      >
                        Sudah Tayang
                      </button>
                      <button
                        type="button"
                        disabled={resolving || effectiveBusy || runPending}
                        onClick={() => resolve(row, "failed")}
                      >
                        Tidak Tayang
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ))
      )}
    </section>
  );

  const previewSection = (
    <section className={styles.preview} aria-label="Preview posting">
      <div className={styles.sectionLabel}>
        PREVIEW <span>Belum dipublikasikan</span>
      </div>
      {previewLoading ? (
        <p className={styles.hint}>Menyiapkan preview…</p>
      ) : preview ? (
        <>
          <p className={styles.topic}>{topic.trim() || "Tanpa topik"}</p>
          <p className={styles.postText}>{preview.text}</p>
          {preview.imageUrl ? (
            <img className={styles.image} src={preview.imageUrl} alt={`Foto ${preview.title}`} />
          ) : (
            <p className={styles.error}>
              Foto produk belum ada. Tambah foto dulu sebelum diposting.
            </p>
          )}
          <div className={styles.promoReply}>
            <strong>Balasan promosi otomatis</strong>
            <p>{preview.promoReply}</p>
          </div>
        </>
      ) : (
        <p className={styles.hint}>Pilih produk aktif dulu buat lihat tampilannya.</p>
      )}
    </section>
  );

  if (inline) {
    return (
      <section className={styles.inlinePage} aria-label="Posting produk ke Threads">
        <div className={styles.inlineToolbar}>
          <div className={styles.inlineAccountPicker}>
            <span
              className={`${styles.inlineDot} ${activeAccount ? styles.inlineDotOk : ""}`}
              aria-hidden="true"
            />
            <select
              className={styles.inlineAccountSelect}
              aria-label="Pilih akun Threads"
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value);
                setHistory([]);
              }}
            >
              {accounts.length === 0 && <option value="">Belum ada akun login</option>}
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                  {account.username ? ` (@${account.username})` : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className={styles.notice} role="status">
            {notice}
          </p>
        )}

        <div className={styles.inlineSplit}>
          <section className={styles.inlineCard} aria-label="Posting Produk Threads">
            <div className={styles.inlineCardHeader}>
              <h3>Posting Produk</h3>
              {activeAccount && (
                <span className={styles.inlineStatusPill}>
                  @{activeAccount.username || activeAccount.name}
                </span>
              )}
            </div>
            <div className={styles.form}>
              <label>
                Pilih produk
                <select
                  value={listingId}
                  onChange={(e) => {
                    setError("");
                    setPreview(null);
                    setPreviewLoading(Boolean(e.target.value));
                    setListingId(e.target.value);
                  }}
                >
                  <option value="">Pilih produk</option>
                  {active.map((listing) => (
                    <option key={listing.id} value={listing.id}>
                      #{listing.id} - {listing.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Topik <span className={styles.optional}>opsional</span>
                <input
                  value={topic}
                  maxLength={100}
                  onChange={(e) => setTopic(e.target.value)}
                  placeholder="Contoh: Berau"
                />
              </label>
              <button
                type="button"
                className="btn btn-primary"
                disabled={
                  !accountId ||
                  !preview ||
                  !preview.imageUrl ||
                  previewLoading ||
                  starting ||
                  runPending ||
                  effectiveBusy
                }
                onClick={submit}
              >
                {starting
                  ? "Memulai…"
                  : runPending || effectiveBusy
                    ? "Lagi diproses…"
                    : "Posting Sekarang"}
              </button>
              {previewSection}
              <div className={styles.inlineScheduleRow}>
                <input
                  aria-label="Jadwalkan posting (WITA)"
                  type="datetime-local"
                  value={scheduledLocal}
                  onChange={(e) => setScheduledLocal(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={
                    !accountId ||
                    !preview?.imageUrl ||
                    !scheduledLocal ||
                    savingSchedule ||
                    previewLoading
                  }
                  onClick={schedulePost}
                >
                  {savingSchedule ? "Menyimpan…" : "Jadwalkan"}
                </button>
              </div>
            </div>
          </section>

          <div className={styles.inlineStack}>
            {scheduleSection}
            {historySection}
          </div>
        </div>
      </section>
    );
  }

  const content = (
    <>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>THREADS</p>
          <h2 id="threads-title">Posting Produk ke Threads</h2>
          <p>Pilih akun dan produk, cek dulu preview-nya sebelum diposting.</p>
        </div>
        <button
          className={styles.close}
          type="button"
          aria-label="Tutup"
          onClick={onClose}
          autoFocus
        >
          ×
        </button>
      </header>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}
      <div className={styles.grid}>
        <section className={styles.form} aria-label="Pengaturan posting">
          <label>
            Akun Threads
            <select
              value={accountId}
              onChange={(e) => {
                setAccountId(e.target.value);
                setHistory([]);
              }}
            >
              <option value="">Pilih akun</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}
                  {account.username ? ` (@${account.username})` : ""}
                </option>
              ))}
            </select>
          </label>
          {!accounts.length && (
            <p className={styles.hint}>
              Belum ada akun Threads yang login. Tambah dan login dulu di tab Akun.
            </p>
          )}
          <label>
            Pilih produk
            <select
              value={listingId}
              onChange={(e) => {
                setError("");
                setPreview(null);
                setPreviewLoading(Boolean(e.target.value));
                setListingId(e.target.value);
              }}
            >
              <option value="">Pilih produk</option>
              {active.map((listing) => (
                <option key={listing.id} value={listing.id}>
                  {listing.title} · #{listing.id}
                </option>
              ))}
            </select>
          </label>
          <label>
            Topik <span className={styles.optional}>opsional</span>
            <input
              value={topic}
              maxLength={100}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Contoh: Berau"
            />
          </label>
          <button
            type="button"
            className="btn btn-primary"
            disabled={
              !accountId ||
              !preview ||
              !preview.imageUrl ||
              previewLoading ||
              starting ||
              runPending ||
              effectiveBusy
            }
            onClick={submit}
          >
            {starting
              ? "Memulai…"
              : runPending || effectiveBusy
                ? "Lagi diproses…"
                : "Posting ke Threads"}
          </button>
          <label>
            Jadwalkan posting (WITA)
            <input
              type="datetime-local"
              value={scheduledLocal}
              onChange={(e) => setScheduledLocal(e.target.value)}
            />
          </label>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={
              !accountId ||
              !preview?.imageUrl ||
              !scheduledLocal ||
              savingSchedule ||
              previewLoading
            }
            onClick={schedulePost}
          >
            {savingSchedule ? "Menyimpan…" : "Simpan jadwal"}
          </button>
        </section>
        {previewSection}
      </div>
      {scheduleSection}
      {historySection}
    </>
  );

  const modalNode = (
    <div className="modal-overlay" onClick={onClose}>
      <div
        className={`modal-content ${styles.modal}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="threads-title"
        onClick={(event) => event.stopPropagation()}
      >
        {content}
      </div>
    </div>
  );

  return typeof document !== "undefined" ? createPortal(modalNode, document.body) : modalNode;
}
