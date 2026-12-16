import { useMemo, useState } from "react";
import { ExternalLink, MessageSquare, RefreshCw, Search, Send, Sparkles, X } from "lucide-react";
import { api } from "../../services/api";
import styles from "../inbox/DmShell.module.css";

const MAX_DM_CHARS = 1000;

function getInitial(name) {
  const clean = String(name || "")
    .replace(/^@/, "")
    .trim();
  return clean ? clean[0].toUpperCase() : "?";
}

export default function InstagramDmPanel({
  accounts = [],
  accountId,
  onSelectAccount = null,
  threads,
  busy,
  unavailable,
  run,
}) {
  const [threadKey, setThreadKey] = useState("");
  const [query, setQuery] = useState("");
  const [messages, setMessages] = useState([]);
  const [dmText, setDmText] = useState("");

  const activeAccount = accounts.find((item) => item.id === accountId) || null;
  const activeThread = threads.find((item) => item.key === threadKey) || null;

  const filteredThreads = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return threads;
    return threads.filter((thread) =>
      `${thread.buyer || ""} ${thread.last_message || ""}`.toLowerCase().includes(q),
    );
  }, [threads, query]);

  async function openThread(key) {
    setThreadKey(key);
    await run(
      () => api.getInstagramMessages(key),
      (result) => {
        setMessages(Array.isArray(result) ? result : []);
        return "";
      },
      { refreshAfter: false },
    );
  }

  async function handleSync() {
    const ok = await run(
      () => api.syncInstagramThreads(accountId),
      (result) => `Chat diperbarui: ${result.threads} percakapan, ${result.messages} pesan.`,
    );
    if (ok && activeThread) {
      await openThread(activeThread.key);
    }
  }

  async function handleFollowup() {
    const ok = await run(
      () => api.runInstagramFollowup(accountId),
      (result) => `Follow-up selesai: ${result.handled} percakapan.`,
    );
    if (ok && activeThread) {
      await openThread(activeThread.key);
    }
  }

  async function handleSend(event) {
    event?.preventDefault();
    if (!activeThread || !dmText.trim() || busy || unavailable) return;
    const targetAccountId = activeThread.account_id || accountId;
    const ok = await run(
      () =>
        api.sendInstagramMessage({
          accountId: targetAccountId,
          threadUrl: activeThread.href,
          text: dmText.trim(),
        }),
      (result) =>
        result?.message || "Pesan sudah dikirim, cek lagi di Instagram untuk pastikan masuk.",
    );
    if (ok === true) {
      setDmText("");
      await openThread(activeThread.key);
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          {accounts.length > 0 && onSelectAccount ? (
            <div className={styles.accountPicker}>
              <span
                className={`${styles.statusDot} ${activeAccount?.linked ? styles.statusDotLinked : ""}`}
                aria-hidden="true"
              />
              <select
                className={styles.accountSelect}
                aria-label="Pilih akun Instagram"
                value={accountId}
                disabled={busy}
                onChange={(event) => onSelectAccount(event.target.value)}
              >
                {!accountId && <option value="">Pilih akun aktif</option>}
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.username ? `@${account.username}` : account.name}
                    {!account.linked
                      ? " (Belum login)"
                      : account.is_active === false
                        ? " (Nonaktif)"
                        : ""}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <span className={styles.sidebarTitle}>DM Instagram</span>
          )}
        </div>
        <div className={styles.toolbarRight}>
          <button
            type="button"
            className={`btn btn-outline ${styles.actionBtn}`}
            disabled={busy || unavailable}
            onClick={handleSync}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Ambil Chat Terbaru</span>
          </button>
          <button
            type="button"
            className={`btn btn-outline ${styles.actionBtn}`}
            disabled={busy || unavailable}
            onClick={handleFollowup}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Follow-up</span>
          </button>
        </div>
      </div>

      <div className={styles.shell}>
        <aside className={styles.sidebar} aria-label="Daftar thread DM Instagram">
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
                placeholder="Cari pengirim atau pesan..."
                aria-label="Cari chat Instagram"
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
                    ? "Belum ada chat masuk. Klik Ambil Chat Terbaru."
                    : "Tidak ada chat yang cocok."}
                </span>
              </div>
            ) : (
              filteredThreads.map((thread) => (
                <button
                  key={thread.key}
                  type="button"
                  className={styles.threadItem}
                  aria-pressed={threadKey === thread.key}
                  disabled={busy}
                  onClick={() => openThread(thread.key)}
                >
                  <span className={styles.avatar} aria-hidden="true">
                    {getInitial(thread.buyer)}
                  </span>
                  <span className={styles.threadMeta}>
                    <span className={styles.threadTop}>
                      <span className={styles.threadName}>{thread.buyer}</span>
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

        <section className={styles.main} aria-label="Percakapan Instagram">
          {!activeThread ? (
            <div className={styles.mainEmpty}>
              <span className={styles.emptyIcon} aria-hidden="true">
                <MessageSquare size={22} />
              </span>
              <h3 className={styles.emptyTitle}>Pilih percakapan</h3>
              <p className={styles.emptyHint}>
                Klik salah satu chat di sebelah kiri untuk baca isi pesan dan balas.
              </p>
            </div>
          ) : (
            <>
              <header className={styles.convHeader}>
                <div className={styles.convIdentity}>
                  <span className={styles.avatar} aria-hidden="true">
                    {getInitial(activeThread.buyer)}
                  </span>
                  <h3 className={styles.convTitle}>{activeThread.buyer}</h3>
                </div>
                {activeThread.href && (
                  <a
                    href={activeThread.href}
                    target="_blank"
                    rel="noreferrer"
                    className={styles.extLink}
                  >
                    <span>Buka</span>
                    <ExternalLink size={12} aria-hidden="true" />
                  </a>
                )}
              </header>

              <div className={styles.messages}>
                {messages.length === 0 ? (
                  <p className={styles.messagesEmpty}>Belum ada pesan tersimpan.</p>
                ) : (
                  messages.map((message) => {
                    const verified = Boolean(message.direction_verified);
                    const isOut = message.sender === "bot";
                    return (
                      <div
                        key={message.id}
                        className={`${styles.bubble} ${isOut ? styles.bubbleOut : ""}`}
                      >
                        <span>{message.text}</span>
                        <span className={styles.bubbleMeta}>
                          <span>{isOut ? "Kita" : "Pembeli"}</span>
                          <span>· {verified ? "Terkonfirmasi" : "Belum pasti"}</span>
                        </span>
                      </div>
                    );
                  })
                )}
              </div>

              <form className={styles.composer} onSubmit={handleSend}>
                <input
                  type="text"
                  className={styles.composerInput}
                  aria-label="Pesan DM Instagram"
                  placeholder="Tulis balasan lalu tekan Enter..."
                  value={dmText}
                  maxLength={MAX_DM_CHARS}
                  onChange={(event) => setDmText(event.target.value)}
                  disabled={busy || unavailable}
                />
                <button
                  type="submit"
                  className={`btn btn-primary ${styles.sendBtn}`}
                  disabled={busy || unavailable || !dmText.trim()}
                >
                  <Send size={14} aria-hidden="true" />
                  <span>Kirim</span>
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
