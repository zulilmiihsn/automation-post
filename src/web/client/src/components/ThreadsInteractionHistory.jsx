import { useEffect, useState } from "react";
import { api } from "../services/api";
import styles from "./ThreadsInteractionHistory.module.css";

const actions = { like: "Like", comment: "Reply", repost: "Repost" };
const statuses = {
  queued: "Antre aksi",
  running: "Menyiapkan aksi",
  unverified: "Belum pasti",
  verified: "Terverifikasi",
  failed: "Gagal",
};
function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      /^(?:www\.)?threads\.(?:com|net)$/i.test(url.hostname) &&
      /^\/@[^/]+\/post\/[A-Za-z0-9_-]+\/?$/.test(url.pathname)
      ? url.href
      : "";
  } catch {
    return "";
  }
}
function utcValue(value) {
  return /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value || "")
    ? value.replace(" ", "T") + "Z"
    : value;
}
function dateLabel(value) {
  if (!value) return "Belum diperiksa";
  const date = new Date(utcValue(value));
  return Number.isFinite(date.getTime())
    ? `${date.toLocaleString("id-ID", { timeZone: "Asia/Makassar", dateStyle: "medium", timeStyle: "short" })} WITA`
    : "Waktu tidak terbaca";
}

export default function ThreadsInteractionHistory() {
  const [accounts, setAccounts] = useState([]);
  const [accountsError, setAccountsError] = useState("");
  const [accountId, setAccountId] = useState("");
  const [status, setStatus] = useState("");
  const [cursors, setCursors] = useState([null]);
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [startingId, setStartingId] = useState(null);
  const [revision, setRevision] = useState(0);
  const cursor = cursors[cursors.length - 1];
  useEffect(() => {
    let active = true;
    api
      .getThreadsAccounts()
      .then((rows) => {
        if (active) setAccounts(rows);
      })
      .catch((err) => {
        if (active) setAccountsError(`Filter akun belum dapat dimuat: ${err.message}`);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const next = await api.getThreadsInteractions(
          { accountId, status, beforeId: cursor },
          controller.signal,
        );
        if (!controller.signal.aborted) setResult(next);
      } catch (err) {
        if (!controller.signal.aborted) setError(err.message);
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [accountId, status, cursor, revision]);
  const pending = Boolean(
    result?.items.some(
      (row) =>
        ["queued", "running"].includes(row.check_status) ||
        ["queued", "running"].includes(row.status),
    ),
  );
  useEffect(() => {
    if (!pending || loading) return undefined;
    const timer = setTimeout(() => setRevision((value) => value + 1), 2500);
    return () => clearTimeout(timer);
  }, [pending, loading, result]);
  function changeFilter(setter, value) {
    setter(value);
    setCursors([null]);
    setResult(null);
    setNotice("");
  }
  function changePage(next) {
    setResult(null);
    setCursors(next);
  }
  async function check(row) {
    if (startingId !== null || !row.can_recheck) return;
    setStartingId(row.id);
    setError("");
    setNotice("");
    try {
      const response = await api.checkThreadsInteraction(row.id, row.account_id);
      setNotice(response.message);
      setRevision((value) => value + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setStartingId(null);
    }
  }
  const counts = result?.counts;
  const total = counts ? Object.values(counts).reduce((sum, value) => sum + value, 0) : 0;
  return (
    <section className={styles.panel} aria-labelledby="threads-history-title" aria-busy={loading}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>THREADS / CATATAN AKSI</p>
          <h2 id="threads-history-title">Riwayat interaksi</h2>
          <p className={styles.hint}>
            Pemeriksaan ulang hanya membaca status. Tidak menjalankan AI, mengirim ulang, atau
            membuka kembali izin duplikat. Membuka percakapan dapat menandainya sudah dibaca.
          </p>
        </div>
        <button
          type="button"
          className="btn btn-outline"
          disabled={loading}
          onClick={() => setRevision((value) => value + 1)}
        >
          Segarkan riwayat
        </button>
      </header>
      <div className={styles.filters}>
        <label>
          Akun
          <select
            value={accountId}
            onChange={(event) => changeFilter(setAccountId, event.target.value)}
          >
            <option value="">Semua akun</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
                {account.username ? ` · @${account.username}` : ""}
                {!account.is_active ? " (nonaktif)" : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(event) => changeFilter(setStatus, event.target.value)}>
            <option value="">Semua status</option>
            {Object.entries(statuses).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {counts && (
          <p className={styles.summary}>
            {total} interaksi total
            <span>
              {counts.verified} terverifikasi · {counts.unverified} belum pasti
            </span>
          </p>
        )}
      </div>
      {accountsError && (
        <p role="status" className={styles.hint}>
          {accountsError}
        </p>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={styles.hint}>
          {notice}
        </p>
      )}
      {pending && (
        <p role="status" className={styles.hint}>
          Ada proses berjalan. Hasil akan diperbarui otomatis; pindah tab tidak menghentikan
          pemeriksaan.
        </p>
      )}
      {!result ? (
        <p className={styles.empty}>
          {error
            ? "Riwayat belum dapat dimuat. Gunakan Segarkan riwayat untuk mencoba lagi."
            : "Memuat riwayat interaksi…"}
        </p>
      ) : result.items.length === 0 ? (
        <p className={styles.empty}>
          Belum ada interaksi untuk filter ini. Tidak ada aksi yang dijalankan dari halaman riwayat.
        </p>
      ) : (
        <div className={styles.list}>
          {result.items.map((row) => {
            const checking = ["queued", "running"].includes(row.check_status);
            return (
              <article
                key={row.id}
                className={styles.row}
                aria-labelledby={`threads-interaction-${row.id}`}
              >
                <div className={styles.rowHeader}>
                  <div>
                    <h3 id={`threads-interaction-${row.id}`}>
                      {actions[row.action] || row.action} <span>#{row.id}</span>
                    </h3>
                    <p className={styles.meta}>
                      {row.account_name}
                      {row.expected_username
                        ? ` · @${row.expected_username}`
                        : " · Identitas pengiriman belum tercatat"}
                    </p>
                  </div>
                  <span className={styles.status} data-status={row.status}>
                    {statuses[row.status] || row.status}
                  </span>
                </div>
                <p className={styles.meta}>
                  {row.submitted_at ? "Submit" : "Dicatat"} ·{" "}
                  <time dateTime={utcValue(row.submitted_at || row.created_at)}>
                    {dateLabel(row.submitted_at || row.created_at)}
                  </time>
                </p>
                {row.action === "comment" && <p className={styles.reply}>{row.comment_text}</p>}
                <div className={styles.links}>
                  {safeUrl(row.post_url) && (
                    <a href={safeUrl(row.post_url)} target="_blank" rel="noreferrer">
                      Buka target
                    </a>
                  )}
                  {row.status === "verified" && safeUrl(row.reply_url) && (
                    <a href={safeUrl(row.reply_url)} target="_blank" rel="noreferrer">
                      Buka balasan terverifikasi
                    </a>
                  )}
                </div>
                {row.action === "comment" && row.status === "verified" && !row.reply_url && (
                  <p className={styles.hint}>Catatan lama: URL balasan tidak tersimpan.</p>
                )}
                {row.error && <p className={styles.hint}>Catatan pengiriman: {row.error}</p>}
                {row.check_status && (
                  <p className={styles.hint}>
                    {checking
                      ? "Pemeriksaan berjalan…"
                      : `Pemeriksaan ${row.check_status === "failed" ? "terhenti" : "selesai"} · ${dateLabel(row.checked_at)}`}
                    {row.check_message ? ` — ${row.check_message}` : ""}
                  </p>
                )}
                {row.status === "unverified" && (
                  <div className={styles.check}>
                    <button
                      type="button"
                      className="btn btn-outline"
                      disabled={loading || startingId !== null || checking || !row.can_recheck}
                      onClick={() => check(row)}
                    >
                      {startingId === row.id || checking
                        ? "Memeriksa…"
                        : "Periksa tanpa kirim ulang"}
                    </button>
                    <p className={styles.hint}>
                      {row.recheck_blocked_reason ||
                        "Jika bukti belum cukup, status tetap belum pasti. Jangan kirim ulang."}
                    </p>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
      <footer className={styles.pagination}>
        <button
          type="button"
          className="btn btn-outline"
          disabled={loading || cursors.length === 1}
          onClick={() => changePage(cursors.slice(0, -1))}
        >
          Lebih baru
        </button>
        <span>Halaman {cursors.length}</span>
        <button
          type="button"
          className="btn btn-outline"
          disabled={loading || !result?.nextBeforeId}
          onClick={() => changePage([...cursors, result.nextBeforeId])}
        >
          Lebih lama
        </button>
      </footer>
    </section>
  );
}
