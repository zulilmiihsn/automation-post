import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, Send, Sparkles } from "lucide-react";
import { api } from "../../services/api";
import styles from "./ThreadsDmPanel.module.css";

export default function ThreadsDmPanel({ disabled = false }) {
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [threads, setThreads] = useState([]);
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [username, setUsername] = useState("");
  const [text, setText] = useState("");
  const [replyText, setReplyText] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [historyLoading, setHistoryLoading] = useState(false);
  const openRequestRef = useRef(0);
  const threadsRequestRef = useRef(0);
  const activeKeyRef = useRef(null);

  const loadThreads = useCallback(async (id) => {
    threadsRequestRef.current += 1;
    const requestId = threadsRequestRef.current;
    if (!id) {
      setThreads([]);
      return [];
    }
    const rows = await api.getThreadsDmThreads(id);
    if (threadsRequestRef.current !== requestId) return [];
    setThreads(rows);
    return rows;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await api.getThreadsAccounts();
        if (cancelled) return;
        const linked = (rows || []).filter((item) => item.linked);
        setAccounts(linked);
        setAccountId(linked[0]?.id || "");
      } catch (loadError) {
        if (!cancelled) setError(loadError.message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    loadThreads(accountId).catch((loadError) => setError(loadError.message));
  }, [accountId, loadThreads]);

  async function openThread(thread) {
    openRequestRef.current += 1;
    const requestId = openRequestRef.current;
    const isDifferentThread = activeKeyRef.current !== thread.key;
    activeKeyRef.current = thread.key;
    setActive(thread);
    if (isDifferentThread) {
      setReplyText("");
      setMessages([]);
    }
    setHistoryLoading(true);
    setError("");
    try {
      const result = await api.getThreadsDmMessages(thread.key);
      if (openRequestRef.current !== requestId) return;
      setMessages(result);
    } catch (loadError) {
      if (openRequestRef.current !== requestId) return;
      setError(loadError.message);
    } finally {
      if (openRequestRef.current === requestId) {
        setHistoryLoading(false);
      }
    }
  }

  async function run(action) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      await action();
    } catch (runError) {
      setError(runError.message);
    } finally {
      setBusy(false);
    }
  }

  function handleSync() {
    run(async () => {
      const result = await api.syncThreadsDm(accountId);
      const partialErrorNote =
        result.errors?.length > 0 ? ` (${result.errors.length} akun gagal dimuat)` : "";
      setNotice(
        `Chat diperbarui: ${result.threads} percakapan, ${result.messages} pesan.${partialErrorNote}`,
      );
      const rows = await loadThreads(accountId);
      if (active) {
        const fresh = rows.find((item) => item.key === active.key) || active;
        await openThread(fresh);
      }
    });
  }

  function handleFollowup() {
    run(async () => {
      const result = await api.runThreadsDmFollowup(accountId);
      setNotice(
        `Follow-up DM Threads selesai: ${result.handled} percakapan.${
          result.uncertain ? " Ada pesan yang belum pasti masuk; cek dulu sebelum kirim ulang." : ""
        }`,
      );
      const rows = await loadThreads(accountId);
      if (active) {
        const fresh = rows.find((item) => item.key === active.key) || active;
        await openThread(fresh);
      }
    });
  }

  function handleSendNew() {
    run(async () => {
      const result = await api.sendThreadsDm({
        accountId,
        username: username.trim(),
        text: text.trim(),
      });
      setNotice(result.message || "Pesan dikirim, cek lagi di Threads untuk pastikan masuk.");
      setText("");
      const rows = await loadThreads(accountId);
      const fresh = rows.find((item) => item.href === result.threadUrl);
      if (fresh) await openThread(fresh);
    });
  }

  function handleSendReply() {
    run(async () => {
      const result = await api.sendThreadsDm({
        accountId: active.account_id,
        threadUrl: active.href,
        text: replyText.trim(),
      });
      setNotice(result.message || "Pesan dikirim, cek lagi di Threads untuk pastikan masuk.");
      setReplyText("");
      const rows = await loadThreads(accountId);
      const fresh = rows.find((item) => item.key === active.key) || active;
      await openThread(fresh);
    });
  }

  const controlsDisabled = disabled || busy || !accountId;

  return (
    <div className={styles.panel}>
      <div className={styles.toolbar}>
        <label className={styles.field}>
          Akun Threads
          <select
            value={accountId}
            onChange={(event) => {
              openRequestRef.current += 1;
              activeKeyRef.current = null;
              setAccountId(event.target.value);
              setActive(null);
              setMessages([]);
              setReplyText("");
              setHistoryLoading(false);
            }}
            disabled={busy}
          >
            {accounts.length === 0 && <option value="">Belum ada akun login</option>}
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.username ? `@${account.username}` : account.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={handleSync}
          disabled={controlsDisabled}
        >
          <RefreshCw size={15} aria-hidden="true" /> Ambil Chat Terbaru
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={handleFollowup}
          disabled={controlsDisabled}
        >
          <Sparkles size={15} aria-hidden="true" /> Follow-up AI
        </button>
      </div>

      <div className={styles.toolbar}>
        <label className={styles.field}>
          Username tujuan
          <input
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="mis. pembeli123"
            autoComplete="off"
          />
        </label>
        <label className={styles.field}>
          Pesan DM Baru
          <textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            placeholder="Tulis pesan untuk memulai percakapan…"
            maxLength={1000}
            rows={2}
          />
        </label>
        <button
          type="button"
          className="btn btn-primary"
          onClick={handleSendNew}
          disabled={controlsDisabled || !username.trim() || !text.trim()}
        >
          <Send size={15} aria-hidden="true" /> Kirim DM
        </button>
      </div>

      {notice && (
        <p className={styles.notice} role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}

      <div className={styles.layout}>
        <div className={styles.threadList} aria-label="Daftar DM Threads">
          {threads.length === 0 && (
            <p className={styles.empty}>Belum ada chat DM. Klik Ambil Chat Terbaru di atas.</p>
          )}
          {threads.map((thread) => (
            <button
              key={thread.key}
              type="button"
              className={styles.threadItem}
              aria-pressed={active?.key === thread.key}
              disabled={busy}
              onClick={() => openThread(thread)}
            >
              <span className={styles.threadUser}>@{thread.username}</span>
              {thread.source === "requests" && (
                <span
                  style={{
                    justifySelf: "start",
                    fontSize: "0.68rem",
                    fontWeight: 700,
                    lineHeight: 1.4,
                    padding: "1px 6px",
                    border: "1px solid var(--border)",
                    borderRadius: "999px",
                    color: "var(--text-muted)",
                  }}
                >
                  Request
                </span>
              )}
              <span className={styles.threadPreview}>{thread.last_message || "Tanpa pesan"}</span>
            </button>
          ))}
        </div>

        <div className={styles.conversation}>
          {!active && (
            <p className={styles.empty}>Pilih chat di sebelah kiri buat baca &amp; balas.</p>
          )}
          {active && (
            <>
              <strong>@{active.username}</strong>
              <div className={styles.bubbles}>
                {messages.length === 0 && (
                  <p className={styles.empty}>Belum ada pesan tersimpan.</p>
                )}
                {messages.map((message) => (
                  <div
                    key={message.id}
                    className={`${styles.bubble} ${message.sender === "bot" ? styles.bubbleOut : ""}`}
                  >
                    {message.text}
                  </div>
                ))}
              </div>
              <div className={styles.replyRow}>
                <label className={styles.field}>
                  Balasan
                  <input
                    value={replyText}
                    onChange={(event) => setReplyText(event.target.value)}
                    placeholder="Balas pesan pembeli terakhir…"
                    maxLength={1000}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={handleSendReply}
                  disabled={controlsDisabled || historyLoading || !replyText.trim()}
                >
                  <Send size={15} aria-hidden="true" /> Balas
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
