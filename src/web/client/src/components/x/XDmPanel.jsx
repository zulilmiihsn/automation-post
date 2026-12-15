import { useEffect, useMemo, useRef, useState } from "react";
import { ExternalLink, MessageSquare, RefreshCw, Search, Send, Sparkles, X } from "lucide-react";
import { api } from "../../services/api";
import { isMessageVerified } from "./xDashboardHelpers";
import styles from "../inbox/DmShell.module.css";

function getInitial(name) {
  const clean = String(name || "")
    .replace(/^@/, "")
    .trim();
  return clean ? clean[0].toUpperCase() : "?";
}

export default function XDmPanel({
  accounts = [],
  accountId,
  activeAccount,
  onSelectAccount = null,
  dmAllAccounts,
  onToggleAllAccounts,
  dmThreads,
  busy,
  unavailable,
  runAction,
  onError,
}) {
  const [activeThread, setActiveThread] = useState(null);
  const [query, setQuery] = useState("");
  const [dmMessages, setDmMessages] = useState([]);
  const [dmHistoryLoading, setDmHistoryLoading] = useState(false);
  const [dmReplyText, setDmReplyText] = useState("");
  const dmOpenSeqRef = useRef(0);

  const dmScopeAccountId = dmAllAccounts ? "" : accountId;

  useEffect(() => {
    return () => {
      dmOpenSeqRef.current += 1;
    };
  }, []);

  const filteredThreads = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return dmThreads;
    return dmThreads.filter((thread) =>
      `${thread.username || ""} ${thread.last_message || ""}`.toLowerCase().includes(q),
    );
  }, [dmThreads, query]);

  async function openDmThread(thread) {
    dmOpenSeqRef.current += 1;
    const seq = dmOpenSeqRef.current;
    const isDifferent = activeThread?.key !== thread.key;
    setActiveThread(thread);
    if (isDifferent) {
      setDmMessages([]);
      setDmReplyText("");
    }
    setDmHistoryLoading(true);
    onError("");
    try {
      const rows = await api.getXDmMessages(thread.key);
      if (dmOpenSeqRef.current !== seq) return;
      setDmMessages(Array.isArray(rows) ? rows : []);
    } catch (loadError) {
      if (dmOpenSeqRef.current !== seq) return;
      onError(loadError.message || "Gagal memuat pesan DM X.");
    } finally {
      if (dmOpenSeqRef.current === seq) {
        setDmHistoryLoading(false);
      }
    }
  }

  async function handleSyncDm() {
    await runAction(
      () => api.syncXDm(dmScopeAccountId),
      (result) => {
        const partial =
          result.errors?.length > 0 ? ` (${result.errors.length} akun gagal dimuat)` : "";
        return `Chat diperbarui: ${result.threads} percakapan, ${result.messages} pesan.${partial}`;
      },
    );
    if (activeThread) {
      await openDmThread(activeThread);
    }
  }

  async function handleRunDmFollowup() {
    await runAction(
      () => api.runXDmFollowup(dmScopeAccountId),
      (result) =>
        `Follow-up selesai: ${result.handled} percakapan.${
          result.uncertain ? " Ada pesan yang belum pasti masuk, cek dulu sebelum kirim ulang." : ""
        }`,
    );
    if (activeThread) {
      await openDmThread(activeThread);
    }
  }

  async function handleSendDm(event) {
    event?.preventDefault();
    if (!activeThread || !dmReplyText.trim() || busy || unavailable) return;
    const targetAccountId = activeThread.account_id || accountId;
    const sent = await runAction(
      () =>
        api.sendXDm({
          accountId: targetAccountId,
          threadUrl: activeThread.href,
          text: dmReplyText.trim(),
        }),
      (result) => result.message || "Pesan dikirim, cek lagi di X untuk pastikan masuk.",
    );
    if (sent) {
      setDmReplyText("");
      await openDmThread(activeThread);
    }
  }

  const actionsDisabled = busy || unavailable || (!dmAllAccounts && !activeAccount?.linked);

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          {accounts.length > 0 && onSelectAccount && (
            <div className={styles.accountPicker}>
              <span
                className={`${styles.statusDot} ${activeAccount?.linked ? styles.statusDotLinked : ""}`}
                aria-hidden="true"
              />
              <select
                className={styles.accountSelect}
                aria-label="Pilih akun X"
                value={accountId}
                disabled={busy || dmAllAccounts}
                onChange={(event) => onSelectAccount(event.target.value)}
              >
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>
                    {account.username ? `@${account.username}` : account.name}
                    {account.linked ? "" : " (Belum login)"}
                  </option>
                ))}
              </select>
            </div>
          )}
          <label className={styles.scopeToggle}>
            <input
              type="checkbox"
              checked={dmAllAccounts}
              onChange={(event) => {
                dmOpenSeqRef.current += 1;
                setActiveThread(null);
                setDmMessages([]);
                setDmReplyText("");
                setDmHistoryLoading(false);
                onToggleAllAccounts(event.target.checked);
              }}
            />
            <span>Semua akun</span>
          </label>
        </div>

        <div className={styles.toolbarRight}>
          <button
            type="button"
            className={`btn btn-outline ${styles.actionBtn}`}
            disabled={actionsDisabled}
            onClick={handleSyncDm}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>Ambil Chat Terbaru</span>
          </button>
          <button
            type="button"
            className={`btn btn-outline ${styles.actionBtn}`}
            disabled={actionsDisabled}
            onClick={handleRunDmFollowup}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Follow-up</span>
          </button>
        </div>
      </div>

      <div className={styles.shell}>
        <aside className={styles.sidebar} aria-label="Daftar thread DM X">
          <div className={styles.sidebarHeader}>
            <div className={styles.sidebarTitleRow}>
              <h3 className={styles.sidebarTitle}>Daftar Chat</h3>
              <span className={styles.countPill}>{dmThreads.length}</span>
            </div>
            <div className={styles.searchWrap}>
              <Search size={13} className={styles.searchIcon} aria-hidden="true" />
              <input
                type="text"
                className={styles.searchInput}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cari username atau pesan..."
                aria-label="Cari chat X"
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
                  {dmThreads.length === 0
                    ? "Belum ada chat masuk. Klik Ambil Chat Terbaru."
                    : "Tidak ada chat yang cocok."}
                </span>
              </div>
            ) : (
              filteredThreads.map((thread) => {
                const handle = String(thread.username || "unknown").replace(/^@/, "");
                return (
                  <button
                    key={thread.key}
                    type="button"
                    className={styles.threadItem}
                    aria-pressed={activeThread?.key === thread.key}
                    disabled={busy}
                    onClick={() => openDmThread(thread)}
                  >
                    <span className={styles.avatar} aria-hidden="true">
                      {getInitial(handle)}
                    </span>
                    <span className={styles.threadMeta}>
                      <span className={styles.threadTop}>
                        <span className={styles.threadName}>@{handle}</span>
                        {thread.source === "requests" && (
                          <span className={`${styles.badge} ${styles.badgeWarn}`}>Request</span>
                        )}
                      </span>
                      <span className={styles.threadPreview}>
                        {thread.last_message || "Tanpa pesan"}
                      </span>
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <section className={styles.main} aria-label="Percakapan X">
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
                    {getInitial(activeThread.username)}
                  </span>
                  <h3 className={styles.convTitle}>
                    @{String(activeThread.username || "unknown").replace(/^@/, "")}
                  </h3>
                  {activeThread.source === "requests" && (
                    <span className={`${styles.badge} ${styles.badgeWarn}`}>Request</span>
                  )}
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

              {dmHistoryLoading ? (
                <div className={styles.skeletonList} aria-busy="true">
                  <div className={styles.skeletonBar} />
                  <div className={styles.skeletonBar} />
                  <div className={styles.skeletonBar} />
                </div>
              ) : (
                <div className={styles.messages}>
                  {dmMessages.length === 0 ? (
                    <p className={styles.messagesEmpty}>Belum ada pesan di chat ini.</p>
                  ) : (
                    dmMessages.map((msg) => {
                      const verified = isMessageVerified(msg);
                      const isOut = msg.sender === "bot";
                      return (
                        <div
                          key={msg.id}
                          className={`${styles.bubble} ${isOut ? styles.bubbleOut : ""}`}
                        >
                          <span>{msg.text}</span>
                          <span className={styles.bubbleMeta}>
                            <span>{isOut ? "Kita" : "Pembeli"}</span>
                            <span>· {verified ? "Terkonfirmasi" : "Belum pasti"}</span>
                          </span>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              <form className={styles.composer} onSubmit={handleSendDm}>
                <input
                  type="text"
                  className={styles.composerInput}
                  aria-label="Balasan DM X"
                  maxLength={1000}
                  placeholder="Tulis balasan lalu tekan Enter..."
                  value={dmReplyText}
                  onChange={(event) => setDmReplyText(event.target.value)}
                  disabled={busy || unavailable || dmHistoryLoading}
                />
                <button
                  type="submit"
                  className={`btn btn-primary ${styles.sendBtn}`}
                  disabled={busy || unavailable || dmHistoryLoading || !dmReplyText.trim()}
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
