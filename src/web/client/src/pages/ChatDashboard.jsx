import { useState, useEffect, useRef, useCallback } from "react";
import { Play, Square, RefreshCw, Send, Search, MessageSquare, Sparkles, X } from "lucide-react";
import { api } from "../services/api";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";
import styles from "../components/inbox/DmShell.module.css";

const CHAT_MAX_THREADS = 30;

function getInitial(name) {
  const clean = String(name || "").trim();
  return clean ? clean[0].toUpperCase() : "?";
}

export default function ChatDashboard() {
  const [isRunningChat, setIsRunningChat] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [accountId, setAccountId] = useState("");
  const [enabledMap, setEnabledMap] = useState(null);
  const [threads, setThreads] = useState([]);
  const [activeKey, setActiveKey] = useState("");
  const [messages, setMessages] = useState([]);
  const [drafts, setDrafts] = useState([]);
  const [replyText, setReplyText] = useState("");
  const [query, setQuery] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [reading, setReading] = useState(false);
  const [sending, setSending] = useState(false);
  const [generatingReply, setGeneratingReply] = useState(false);
  const [progress, setProgress] = useState("");
  const msgEndRef = useRef(null);
  const toast = useToast();
  const confirm = useConfirm();

  const openThread = useCallback(
    async (key, auto = false) => {
      setActiveKey(key);
      try {
        const data = await api.getChatMessages(key);
        setMessages(data.messages || []);
        setDrafts(data.drafts || []);
        if ((data.messages || []).length === 0 && !auto) {
          setReading(true);
          try {
            const read = await api.readChatThread(key);
            if (read.complete === false) {
              toast.error(
                `${read.ambiguous} pesan dilewati: pengirim tidak pasti. Riwayat belum lengkap.`,
              );
            }
            const fresh = await api.getChatMessages(key);
            setMessages(fresh.messages || []);
            setDrafts(fresh.drafts || []);
          } catch (e) {
            toast.error("Gagal muat riwayat: " + e.message);
          } finally {
            setReading(false);
          }
        }
      } catch (err) {
        toast.error("Gagal buka thread: " + err.message);
      }
    },
    [toast],
  );

  const loadThreads = useCallback(async (acc) => {
    setLoadingThreads(true);
    try {
      const rows = await api.getChatThreads({ accountId: acc || undefined, limit: 50 });
      setThreads(Array.isArray(rows) ? rows : []);
    } catch (err) {
      console.error("Chat threads error:", err);
    } finally {
      setLoadingThreads(false);
    }
  }, []);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const accs = await api.getAccounts();
        const act = accs ? accs.filter((a) => a.isActive && a.linked) : [];
        setAccounts(act);
        const cfg = await api.getConfig().catch(() => ({}));
        let enabled = null;
        try {
          const arr = JSON.parse(cfg.chat_enabled_accounts || "null");
          if (Array.isArray(arr)) enabled = new Set(arr.map(String));
        } catch {
          enabled = null;
        }
        setEnabledMap(enabled);
        if (act.length > 0) {
          setAccountId(act[0].id);
          loadThreads(act[0].id);
        } else {
          setLoadingThreads(false);
        }
      } catch (err) {
        console.error("Chat dashboard error:", err);
        setLoadingThreads(false);
      } finally {
        setLoadingAccounts(false);
      }
    };
    fetchData();
  }, [loadThreads]);

  useEffect(() => {
    let es = null;
    let retryTimeout = null;
    const connectStream = () => {
      if (es) es.close();
      es = new EventSource("/api/stream-logs?mode=all");
      es.onmessage = (event) => {
        const streamData = JSON.parse(event.data);
        if (streamData.type === "status" && streamData.mode === "chat") {
          setIsRunningChat(streamData.isRunning);
        }
        if (streamData.done && streamData.mode === "chat") setIsRunningChat(false);
      };
      es.onerror = () => {
        es.close();
        retryTimeout = setTimeout(connectStream, 3000);
      };
    };
    connectStream();
    return () => {
      if (es) es.close();
      if (retryTimeout) clearTimeout(retryTimeout);
    };
  }, []);

  useEffect(() => {
    msgEndRef.current?.scrollIntoView({ behavior: "auto" });
  }, [messages, drafts, activeKey]);

  const isChatOn = (id) => !enabledMap || enabledMap.has(String(id));

  const toggleChatAccount = async (id) => {
    if (!id) return;
    const next = new Set(enabledMap || accounts.map((a) => String(a.id)));
    if (next.has(String(id))) next.delete(String(id));
    else next.add(String(id));
    setEnabledMap(next);
    try {
      await api.setConfig("chat_enabled_accounts", JSON.stringify([...next]));
      toast.success(
        next.has(String(id)) ? "Akun ikut auto-balas chat" : "Akun dimatikan dari auto-balas chat",
      );
    } catch (err) {
      toast.error("Gagal simpan toggle: " + err.message);
    }
  };

  const handleSync = async () => {
    if (syncing || reading) return;
    setSyncing(true);
    setProgress("Memuat...");
    try {
      const targets = accounts.filter((a) => isChatOn(a.id));
      let total = 0;
      for (let i = 0; i < targets.length; i++) {
        const a = targets[i];
        setProgress(`${i + 1}/${targets.length} ${a.fbName || a.name}...`);
        try {
          const r = await api.syncChatInbox(a.id);
          total += r.threads || 0;
        } catch (e) {
          toast.error(`Gagal sinkron ${a.fbName || a.name}: ` + e.message);
        }
      }
      toast.success(`Chat diperbarui: ${targets.length} akun, ${total} percakapan`);
      loadThreads(accountId);
    } catch (err) {
      toast.error("Gagal sinkron: " + err.message);
    } finally {
      setSyncing(false);
      setProgress("");
    }
  };

  const handleFollowup = async () => {
    if (!(await confirm("Sapa ulang pembeli yang belum balas selama 2 hari (maks 2x per chat)?")))
      return;
    setSyncing(true);
    try {
      const r = await api.runChatFollowup(accountId || undefined);
      const n = (r.results || []).filter((x) => x.status === "submitted").length;
      if (r.uncertain) {
        toast.error(
          `Follow-up dihentikan karena ada hasil ragu. ${n} pesan sempat dikirim; cek dulu sebelum kirim ulang.`,
        );
      } else {
        toast.success(`${n} pesan follow-up dikirim; cek di Facebook untuk pastikan masuk.`);
      }
      loadThreads(accountId);
    } catch (err) {
      toast.error("Gagal follow-up: " + err.message);
    } finally {
      setSyncing(false);
    }
  };

  const handleSend = async (event) => {
    event?.preventDefault();
    const text = replyText.trim();
    if (!text || !activeKey || sending) return;
    if (!(await confirm("Kirim pesan ke percakapan ini?"))) return;
    setSending(true);
    try {
      const th = threads.find((t) => t.key === activeKey);
      await api.sendChatMessage(th.account_id, activeKey, text);
      setReplyText("");
      openThread(activeKey, true);
      toast.success("Pesan sudah dikirim; cek di Facebook untuk pastikan masuk.");
    } catch (err) {
      toast.error("Gagal kirim: " + err.message);
    } finally {
      setSending(false);
    }
  };

  const handleGenerateReply = async () => {
    if (!activeKey || generatingReply) return;
    setGeneratingReply(true);
    try {
      const result = await api.generateChatReply(activeKey, "api");
      if (result?.reply) setReplyText(result.reply);
      toast.success("Saran balasan siap. Cek dulu sebelum kirim.");
    } catch (err) {
      toast.error("Gagal buat saran balasan: " + err.message);
    } finally {
      setGeneratingReply(false);
    }
  };

  const handleStartChat = async () => {
    if (!(await confirm("Jalankan auto-balas chat Facebook sekarang?"))) return;
    try {
      const res = await fetch("/api/run-automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "chat" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Gagal memulai chat");
      toast.success("Auto-balas chat dijalankan");
    } catch (err) {
      toast.error("Error: " + err.message);
    }
  };

  const handleStopChat = async () => {
    if (!(await confirm("Hentikan auto-balas chat yang sedang berjalan?"))) return;
    try {
      const res = await fetch("/api/stop-automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "chat" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || data.message || "Gagal menghentikan bot chat");
      toast.success(data.message || "Auto-balas chat dihentikan");
    } catch (err) {
      toast.error("Gagal menghentikan bot chat: " + err.message);
    }
  };

  const activeAccount = accounts.find((a) => String(a.id) === String(accountId)) || null;
  const activeThread = threads.find((t) => t.key === activeKey) || null;
  const visibleThreads = threads.filter((t) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${t.buyer} ${t.topic} ${t.last_message || ""}`.toLowerCase().includes(q);
  });

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <div className={styles.accountPicker}>
            <span
              className={`${styles.statusDot} ${activeAccount?.linked ? styles.statusDotLinked : ""}`}
              aria-hidden="true"
            />
            <select
              className={styles.accountSelect}
              aria-label="Pilih akun Facebook"
              value={accountId}
              disabled={loadingAccounts || syncing || reading}
              onChange={(event) => {
                const nextId = event.target.value;
                setAccountId(nextId);
                setActiveKey("");
                setMessages([]);
                setDrafts([]);
                setQuery("");
                loadThreads(nextId);
              }}
            >
              {accounts.length === 0 && <option value="">Belum ada akun aktif</option>}
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.fbName || a.name}
                </option>
              ))}
            </select>
          </div>

          {activeAccount && (
            <label className={styles.scopeToggle} title="Ikutkan akun ini saat auto-balas aktif">
              <input
                type="checkbox"
                checked={isChatOn(activeAccount.id)}
                onChange={() => toggleChatAccount(activeAccount.id)}
              />
              <span>Auto-balas akun ini</span>
            </label>
          )}
        </div>

        <div className={styles.toolbarRight}>
          {(syncing || reading) && progress ? (
            <span className={styles.badge}>{progress}</span>
          ) : null}
          <button
            type="button"
            className={`btn btn-outline ${styles.actionBtn}`}
            onClick={handleSync}
            disabled={syncing || reading || accounts.length === 0}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{syncing ? "Memuat..." : "Ambil Chat Terbaru"}</span>
          </button>
          <button
            type="button"
            className={`btn btn-outline ${styles.actionBtn}`}
            onClick={handleFollowup}
            disabled={syncing || reading || accounts.length === 0}
          >
            <Sparkles size={14} aria-hidden="true" />
            <span>Follow-up</span>
          </button>
          {isRunningChat ? (
            <button
              type="button"
              className={`btn btn-danger ${styles.actionBtn}`}
              onClick={handleStopChat}
            >
              <Square size={13} fill="currentColor" aria-hidden="true" />
              <span>Matikan Auto</span>
            </button>
          ) : (
            <button
              type="button"
              className={`btn btn-primary ${styles.actionBtn}`}
              onClick={handleStartChat}
              disabled={accounts.length === 0}
            >
              <Play size={13} fill="currentColor" aria-hidden="true" />
              <span>Jalankan Auto</span>
            </button>
          )}
        </div>
      </div>

      <div className={styles.shell}>
        <aside className={styles.sidebar} aria-label="Daftar Chat Facebook">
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
                placeholder="Cari pembeli atau produk..."
                aria-label="Cari chat Facebook"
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
            {loadingThreads ? (
              <div className={styles.skeletonList}>
                <div className={styles.skeletonBar} />
                <div className={styles.skeletonBar} />
                <div className={styles.skeletonBar} />
              </div>
            ) : visibleThreads.length === 0 ? (
              <div className={styles.sidebarEmpty}>
                <MessageSquare size={20} aria-hidden="true" />
                <span>
                  {threads.length === 0
                    ? "Belum ada chat. Klik Ambil Chat Terbaru."
                    : "Tidak ada chat yang cocok."}
                </span>
              </div>
            ) : (
              visibleThreads.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className={styles.threadItem}
                  aria-pressed={activeKey === t.key}
                  onClick={() => openThread(t.key)}
                >
                  <span className={styles.avatar} aria-hidden="true">
                    {getInitial(t.buyer)}
                  </span>
                  <span className={styles.threadMeta}>
                    <span className={styles.threadTop}>
                      <span className={styles.threadName}>{t.buyer || "Pembeli"}</span>
                    </span>
                    <span className={styles.threadPreview}>
                      {t.last_message || t.topic || "Tanpa pesan"}
                    </span>
                  </span>
                </button>
              ))
            )}
          </div>
        </aside>

        <section className={styles.main} aria-label="Percakapan Facebook">
          {!activeThread ? (
            <div className={styles.mainEmpty}>
              <span className={styles.emptyIcon} aria-hidden="true">
                <MessageSquare size={22} />
              </span>
              <h3 className={styles.emptyTitle}>Pilih percakapan</h3>
              <p className={styles.emptyHint}>
                Klik salah satu chat di sebelah kiri untuk baca isi pesan dan kirim balasan.
              </p>
            </div>
          ) : (
            <>
              <header className={styles.convHeader}>
                <div className={styles.convIdentity}>
                  <span className={styles.avatar} aria-hidden="true">
                    {getInitial(activeThread.buyer)}
                  </span>
                  <div>
                    <h3 className={styles.convTitle}>{activeThread.buyer}</h3>
                    {activeThread.topic ? (
                      <div className={styles.threadPreview}>{activeThread.topic}</div>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  className={`btn btn-outline ${styles.actionBtn}`}
                  onClick={() => openThread(activeKey)}
                  disabled={reading || syncing}
                  title={`Muat ulang riwayat chat (maks ${CHAT_MAX_THREADS} thread)`}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  <span>{reading ? "Memuat..." : "Muat Riwayat"}</span>
                </button>
              </header>

              <div className={styles.messages}>
                {messages.length === 0 ? (
                  <p className={styles.messagesEmpty}>
                    Belum ada riwayat tersimpan. Klik Muat Riwayat di kanan atas.
                  </p>
                ) : (
                  messages.map((m) =>
                    m.sender === "system" ? (
                      <p key={m.id} className={styles.messagesEmpty}>
                        {m.text}
                      </p>
                    ) : (
                      <div
                        key={m.id}
                        className={`${styles.bubble} ${m.sender !== "buyer" ? styles.bubbleOut : ""}`}
                      >
                        <span>{m.text}</span>
                        <span className={styles.bubbleMeta}>
                          <span>
                            {m.sender === "buyer" ? "Pembeli" : m.sender === "bot" ? "Bot" : "Kamu"}
                          </span>
                          {m.sent_at ? <span>· {m.sent_at}</span> : null}
                        </span>
                      </div>
                    ),
                  )
                )}
                {drafts.map((d) => (
                  <div key={`d-${d.id}`} className={`${styles.bubble} ${styles.bubbleOut}`}>
                    <span>{d.draft}</span>
                    <span className={styles.bubbleMeta}>Draf bot · pending</span>
                  </div>
                ))}
                <div ref={msgEndRef} />
              </div>

              <form className={styles.composer} onSubmit={handleSend}>
                <button
                  type="button"
                  className={`btn btn-outline ${styles.actionBtn}`}
                  onClick={handleGenerateReply}
                  disabled={generatingReply || !activeKey}
                  title="Buatkan saran balasan tanpa langsung kirim"
                >
                  <Sparkles size={14} aria-hidden="true" />
                  <span>{generatingReply ? "..." : "Saran"}</span>
                </button>
                <input
                  type="text"
                  className={styles.composerInput}
                  aria-label="Tulis balasan Facebook"
                  value={replyText}
                  onChange={(event) => setReplyText(event.target.value)}
                  placeholder="Tulis balasan lalu tekan Enter..."
                  disabled={sending}
                />
                <button
                  type="submit"
                  className={`btn btn-primary ${styles.sendBtn}`}
                  disabled={sending || !replyText.trim()}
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
