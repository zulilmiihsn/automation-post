import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { api } from "../../services/api";
import Modal from "../ui/Modal";
import styles from "../inbox/DmShell.module.css";

function getInitial(name) {
  const clean = String(name || "")
    .replace(/^@/, "")
    .trim();
  return clean ? clean[0].toUpperCase() : "?";
}

export default function ThreadsDmPanel({ disabled = false }) {
  const [accounts, setAccounts] = useState([]);
  const [accountId, setAccountId] = useState("");
  const [threads, setThreads] = useState([]);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(null);
  const [messages, setMessages] = useState([]);
  const [showNewModal, setShowNewModal] = useState(false);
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
  const msgEndRef = useRef(null);

  const loadThreads = useCallback(async (id) => {
    threadsRequestRef.current += 1;
    const requestId = threadsRequestRef.current;
    if (!id) {
      setThreads([]);
      return [];
    }
    const rows = await api.getThreadsDmThreads(id);
    if (threadsRequestRef.current !== requestId) return [];
    setThreads(Array.isArray(rows) ? rows : []);
    return Array.isArray(rows) ? rows : [];
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const rows = await api.getThreadsAccounts();
        if (cancelled) return;
        const linked = (rows || []).filter((item) => item.linked && item.is_active !== false);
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

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: "auto" });
  }, [messages, active?.key]);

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
      setMessages(Array.isArray(result) ? result : []);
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
      return true;
    } catch (runError) {
      setError(runError.message);
      return false;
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
        `Follow-up DM selesai: ${result.handled} percakapan.${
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

  async function handleSendNew(event) {
    event?.preventDefault();
    if (!username.trim() || !text.trim()) return;
    const ok = await run(async () => {
      const result = await api.sendThreadsDm({
        accountId,
        username: username.trim().replace(/^@/, ""),
        text: text.trim(),
      });
      setNotice(result.message || "Pesan dikirim, cek lagi di Threads untuk pastikan masuk.");
      setText("");
      setUsername("");
      setShowNewModal(false);
      const rows = await loadThreads(accountId);
      const fresh = rows.find((item) => item.href === result.threadUrl);
      if (fresh) await openThread(fresh);
    });
    if (!ok) {
      /* Error ditampilkan di banner agar user bisa baca. */
    }
  }

  function handleSendReply(event) {
    event?.preventDefault();
    if (!active || !replyText.trim() || controlsDisabled || historyLoading) return;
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

  const filteredThreads = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((thread) =>
      `${thread.username || ""} ${thread.last_message || ""}`.toLowerCase().includes(q),
    );
  }, [threads, query]);

  const controlsDisabled = disabled || busy || !accountId;

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <div className={styles.accountPicker}>
            <span
              className={`${styles.statusDot} ${accountId ? styles.statusDotLinked : ""}`}
              aria-hidden="true"
            />
            <select
              className={styles.accountSelect}
              aria-label="Akun Threads"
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
          </div>
        </div>

        <div className={styles.toolbarRight}>
          <button
            type="button"
            className={`btn btn-outline ${styles.actionBtn}`}
            onClick={handleSync}
            disabled={controlsDisabled}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Ambil Chat Terbaru</span>
          </button>
          <button
            type="button"
            className={`btn btn-outline ${styles.actionBtn}`}
            onClick={handleFollowup}
            disabled={controlsDisabled}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Follow-up</span>
          </button>
          <button
            type="button"
            className={`btn btn-primary ${styles.actionBtn}`}
            onClick={() => setShowNewModal(true)}
            disabled={controlsDisabled}
          >
            <Plus size={14} aria-hidden="true" />
            <span>DM Baru</span>
          </button>
        </div>
      </div>

      {notice && (
        <p className={`${styles.banner} ${styles.bannerOk}`} role="status">
          <CheckCircle2 size={15} aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}
      {error && (
        <p className={`${styles.banner} ${styles.bannerErr}`} role="alert">
          <AlertCircle size={15} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      <div className={styles.shell}>
        <aside className={styles.sidebar} aria-label="Daftar DM Threads">
          <div className={styles.sidebarHeader}>
            <div className={styles.sidebarTitleRow}>
              <h3 className={styles.sidebarTitle}>Daftar Chat</h3>
              <span className={styles.countPill}>{threads.length}</span>
            </div>
            <div className={styles.searchWrap}>
              <Search size={13} className={styles.searchIcon} aria-hidden="true" />
              <input
                type="text"
                className={styles.searchInput}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cari username atau pesan..."
                aria-label="Cari chat Threads"
              />
              {query ? (
                <button
                  type="button"
                  className={styles.searchClear}
                  onClick={() => setQuery("")}
                  aria-label="Hapus pencarian"
                >
                  <X size={12} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>

          <div className={styles.threadList}>
            {filteredThreads.length === 0 ? (
              <div className={styles.sidebarEmpty}>
                <MessageSquare size={20} aria-hidden="true" />
                <span>
                  {threads.length === 0
                    ? "Belum ada chat. Klik Ambil Chat Terbaru."
                    : "Tidak ada chat yang cocok."}
                </span>
              </div>
            ) : (
              filteredThreads.map((thread) => (
                <button
                  key={thread.key}
                  type="button"
                  className={styles.threadItem}
                  aria-pressed={active?.key === thread.key}
                  disabled={busy}
                  onClick={() => openThread(thread)}
                >
                  <span className={styles.avatar} aria-hidden="true">
                    {getInitial(thread.username)}
                  </span>
                  <span className={styles.threadMeta}>
                    <span className={styles.threadTop}>
                      <span className={styles.threadName}>@{thread.username}</span>
                      {thread.source === "requests" && (
                        <span className={`${styles.badge} ${styles.badgeWarn}`}>Request</span>
                      )}
                    </span>
                    <span className={styles.threadPreview}>
                      {thread.last_message || "Tanpa pesan"}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </aside>

        <section className={styles.main} aria-label="Percakapan Threads">
          {!active ? (
            <div className={styles.mainEmpty}>
              <span className={styles.emptyIcon} aria-hidden="true">
                <MessageSquare size={22} />
              </span>
              <h3 className={styles.emptyTitle}>Pilih percakapan</h3>
              <p className={styles.emptyHint}>
                Klik salah satu chat di sebelah kiri untuk baca isi pesan dan kirim balasan.
              </p>
              <button
                type="button"
                className={`btn btn-outline ${styles.actionBtn}`}
                onClick={() => setShowNewModal(true)}
                disabled={controlsDisabled}
              >
                <Plus size={14} aria-hidden="true" />
                <span>Tulis DM Baru</span>
              </button>
            </div>
          ) : (
            <>
              <header className={styles.convHeader}>
                <div className={styles.convIdentity}>
                  <span className={styles.avatar} aria-hidden="true">
                    {getInitial(active.username)}
                  </span>
                  <h3 className={styles.convTitle}>@{active.username}</h3>
                  {active.source === "requests" && (
                    <span className={`${styles.badge} ${styles.badgeWarn}`}>Request</span>
                  )}
                </div>
                {active.href && (
                  <a href={active.href} target="_blank" rel="noreferrer" className={styles.extLink}>
                    <span>Buka</span>
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
              </header>

              {historyLoading ? (
                <div className={styles.skeletonList} aria-busy="true">
                  <div className={styles.skeletonBar} />
                  <div className={styles.skeletonBar} />
                  <div className={styles.skeletonBar} />
                </div>
              ) : (
                <div className={styles.messages}>
                  {messages.length === 0 ? (
                    <p className={styles.messagesEmpty}>Belum ada pesan tersimpan di chat ini.</p>
                  ) : (
                    messages.map((message) => (
                      <div
                        key={message.id}
                        className={`${styles.bubble} ${message.sender === "bot" ? styles.bubbleOut : ""}`}
                      >
                        <span>{message.text}</span>
                      </div>
                    ))
                  )}
                  <div ref={msgEndRef} />
                </div>
              )}

              <form className={styles.composer} onSubmit={handleSendReply}>
                <input
                  type="text"
                  className={styles.composerInput}
                  aria-label="Balas DM Threads"
                  value={replyText}
                  onChange={(event) => setReplyText(event.target.value)}
                  placeholder="Tulis balasan lalu tekan Enter..."
                  maxLength={1000}
                  disabled={controlsDisabled || historyLoading}
                />
                <button
                  type="submit"
                  className={`btn btn-primary ${styles.sendBtn}`}
                  disabled={controlsDisabled || historyLoading || !replyText.trim()}
                >
                  <Send size={14} aria-hidden="true" />
                  <span>Kirim</span>
                </button>
              </form>
            </>
          )}
        </section>
      </div>

      <Modal
        open={showNewModal}
        onClose={() => {
          if (!busy) setShowNewModal(false);
        }}
        dismissible={!busy}
        size="sm"
        title="DM Baru Threads"
        description="Mulai percakapan baru ke username Threads."
        footer={
          <>
            <button
              type="button"
              className="btn btn-outline"
              onClick={() => setShowNewModal(false)}
              disabled={busy}
            >
              Batal
            </button>
            <button
              type="submit"
              form="threads-new-dm-form"
              className="btn btn-primary"
              disabled={controlsDisabled || !username.trim() || !text.trim()}
            >
              <Send size={14} aria-hidden="true" />
              <span>{busy ? "Mengirim..." : "Kirim DM"}</span>
            </button>
          </>
        }
      >
        <form id="threads-new-dm-form" className={styles.modalForm} onSubmit={handleSendNew}>
          <label className={styles.modalField}>
            <span className={styles.modalLabel}>Username tujuan</span>
            <input
              className={styles.modalInput}
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder="Contoh: pembeli123"
              autoComplete="off"
              disabled={busy}
              autoFocus
            />
          </label>
          <label className={styles.modalField}>
            <span className={styles.modalLabel}>Pesan</span>
            <textarea
              className={styles.modalTextarea}
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder="Tulis pesan untuk memulai percakapan..."
              maxLength={1000}
              disabled={busy}
            />
            <span className={styles.charHint}>{text.length} / 1000</span>
          </label>
        </form>
      </Modal>
    </div>
  );
}
