import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../services/api";
import styles from "./ThreadsModal.module.css";

function safeUrl(value) {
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

export default function ThreadsReplies({ postId, title, busy, automation = null }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [scanning, setScanning] = useState(false);
  const prevAutomationStatusRef = useRef(automation?.status);
  const [draftId, setDraftId] = useState(null);
  const [draft, setDraft] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try {
      setData(await api.getThreadsReplies(postId));
      setError("");
    } catch (err) {
      setError(err.message);
    }
  }, [postId]);
  useEffect(() => {
    Promise.resolve().then(load);
  }, [load]);
  useEffect(() => {
    const prevStatus = prevAutomationStatusRef.current;
    prevAutomationStatusRef.current = automation?.status;
    if (!scanning) return undefined;
    if (
      automation?.ready &&
      automation.status !== prevStatus &&
      !automation.status?.isRunningThreads
    ) {
      Promise.resolve().then(async () => {
        setScanning(false);
        await load();
      });
    }
    return undefined;
  }, [scanning, automation?.ready, automation?.status, load]);
  const sync = async () => {
    setError("");
    setNotice("");
    try {
      await api.syncThreadsReplies(postId);
      setScanning(true);
      automation?.refresh?.();
    } catch (err) {
      setError(err.message);
    }
  };
  const mark = async (reply) => {
    setError("");
    try {
      await api.markThreadsReply(reply.id, !reply.handled);
      await load();
    } catch (err) {
      setError(err.message);
    }
  };
  const makeDraft = (reply) => {
    setDraftId(reply.id);
    setDraft(
      `Halo @${reply.author}, terima kasih sudah menghubungi. ${title ? `Terkait ${title}, ` : ""}apa yang ingin ditanyakan?`,
    );
    setNotice("");
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setNotice(
        "Draft disalin. Buka balasan di Threads dan kirim secara manual setelah diperiksa.",
      );
    } catch {
      setError("Tidak bisa menyalin otomatis. Pilih dan salin teks secara manual.");
    }
  };
  return (
    <div className={styles.replies}>
      <div className={styles.sectionLabel}>
        BALASAN YANG TERSIMPAN{" "}
        <button type="button" onClick={sync} disabled={busy || scanning}>
          {scanning ? "Memeriksa…" : "Periksa Threads"}
        </button>
      </div>
      <p className={styles.hint}>
        Pemeriksaan hanya membaca balasan yang terlihat; balasan tersembunyi atau belum dimuat
        mungkin tidak tercakup. Tidak ada balasan yang dikirim otomatis.
      </p>
      {data?.scan && (
        <p className={styles.hint}>
          Terakhir diperiksa: {data.scan.checked_at} UTC · {data.scan.message || data.scan.status}
        </p>
      )}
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
      {!data ? (
        <p className={styles.hint}>Memuat balasan…</p>
      ) : !data.replies.length ? (
        <p className={styles.hint}>
          {data.scan
            ? "Belum ada balasan yang tersimpan."
            : "Belum diperiksa. Klik Periksa Threads."}
        </p>
      ) : (
        data.replies.map((reply) => (
          <div className={styles.replyRow} key={reply.id}>
            <div>
              <strong>@{reply.author}</strong>{" "}
              <span className={styles.hint}>
                · {reply.handled ? "Sudah ditangani" : "Belum ditangani"}
                {reply.published_at ? ` · ${reply.published_at}` : ""}
              </span>
            </div>
            <p className={styles.replyText}>{reply.body}</p>
            <div className={styles.resolveActions}>
              {safeUrl(reply.reply_url) && (
                <a href={safeUrl(reply.reply_url)} target="_blank" rel="noreferrer">
                  Buka balasan
                </a>
              )}
              <button type="button" onClick={() => mark(reply)}>
                {reply.handled ? "Tandai belum ditangani" : "Tandai ditangani"}
              </button>
              <button type="button" onClick={() => makeDraft(reply)}>
                Siapkan draft
              </button>
            </div>
            {draftId === reply.id && (
              <div className={styles.resolve}>
                <label>
                  Draft untuk diperiksa
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    rows={4}
                    maxLength={500}
                  />
                </label>
                <div className={styles.resolveActions}>
                  <button type="button" onClick={copy} disabled={!draft.trim()}>
                    Salin draft
                  </button>
                </div>
                <p className={styles.hint}>
                  Draft belum dikirim. Periksa fakta dan kirim manual di Threads.
                </p>
              </div>
            )}
          </div>
        ))
      )}
    </div>
  );
}
