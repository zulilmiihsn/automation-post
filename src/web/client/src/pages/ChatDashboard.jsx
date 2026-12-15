import { useState, useEffect, useRef, useCallback } from "react";
import { Play, Square, Activity, RefreshCw, Send } from "lucide-react";
import { api } from "../services/api";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";
import ChatThreadList from "../components/chat/ChatThreadList";
import ChatConversation from "../components/chat/ChatConversation";
import styles from "./ChatDashboard.module.css";

const CHAT_MAX_THREADS = 30;

export default function ChatDashboard() {
  const [isRunningChat, setIsRunningChat] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [accountId, setAccountId] = useState("");
  const [enabledMap, setEnabledMap] = useState(null);
  const [threads, setThreads] = useState([]);
  const [counts, setCounts] = useState({});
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
  const [lastSync, setLastSync] = useState("");
  const msgBoxRef = useRef(null);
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

  const loadThreads = useCallback(
    async (acc) => {
      setLoadingThreads(true);
      try {
        const rows = await api.getChatThreads({ accountId: acc || undefined, limit: 50 });
        setThreads(rows || []);
        if (rows && rows.length > 0) {
          openThread(rows[0].key);
        }
      } catch (err) {
        console.error("Chat threads error:", err);
      }
      try {
        const all = await api.getChatThreads({ limit: 200 });
        const c = {};
        for (const t of all || []) c[t.account_id] = (c[t.account_id] || 0) + 1;
        setCounts(c);
      } catch {
        /* ignore */
      } finally {
        setLoadingThreads(false);
      }
    },
    [openThread],
  );

  useEffect(() => {
    const fetchData = async () => {
      try {
        const accs = await api.getAccounts();
        const act = accs ? accs.filter((a) => a.isActive) : [];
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

  const isChatOn = (id) => !enabledMap || enabledMap.has(String(id));

  const toggleChatAccount = async (id) => {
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

  useEffect(() => {
    const el = msgBoxRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, drafts, activeKey]);

  const handleSync = async () => {
    if (syncing || reading) return;
    setSyncing(true);
    setProgress("Mulai...");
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
      setLastSync(new Date().toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" }));
      toast.success(`Sinkron ${targets.length} akun, ${total} thread`);
      loadThreads(accountId);
    } catch (err) {
      toast.error("Gagal sinkron: " + err.message);
    } finally {
      setSyncing(false);
      setProgress("");
    }
  };

  const handleReadAll = async () => {
    const targets = accounts.filter((a) => isChatOn(a.id));
    if (targets.length === 0 || syncing) return;
    if (
      !(await confirm(
        `Ambil isi chat dari maks ${CHAT_MAX_THREADS} percakapan per akun (${targets.length} akun)? Semua chat akan terbaca dan butuh beberapa menit, lanjut?`,
      ))
    )
      return;
    setReading(true);
    try {
      for (let i = 0; i < targets.length; i++) {
        const a = targets[i];
        setProgress(`Sinkron ${i + 1}/${targets.length} ${a.fbName || a.name}...`);
        try {
          await api.syncChatInbox(a.id, CHAT_MAX_THREADS);
        } catch (e) {
          toast.error(`Gagal sinkron ${a.fbName || a.name}: ` + e.message);
        }
        let rows = [];
        try {
          rows = await api.getChatThreads({ accountId: a.id, limit: 50 });
        } catch (e) {
          toast.error(`Gagal daftar ${a.fbName || a.name}: ` + e.message);
          continue;
        }
        const recent = (rows || []).slice(0, CHAT_MAX_THREADS);
        for (let j = 0; j < recent.length; j++) {
          const t = recent[j];
          setProgress(
            `Baca ${i + 1}/${targets.length} ${a.fbName || a.name} ${j + 1}/${recent.length}...`,
          );
          try {
            const read = await api.readChatThread(t.key);
            if (read.complete === false) {
              toast.error(
                `Riwayat ${t.buyer} belum lengkap: ${read.ambiguous} pesan ambigu dilewati.`,
              );
            }
          } catch (e) {
            toast.error(`Gagal ${t.buyer}: ` + e.message);
          }
        }
      }
      toast.success("Semua isi chat selesai diambil");
      loadThreads(accountId);
      if (activeKey) openThread(activeKey);
    } finally {
      setReading(false);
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

  const handleSend = async () => {
    const text = replyText.trim();
    if (!text || !activeKey) return;
    if (!(await confirm("Kirim pesan ke thread ini?"))) return;
    setSending(true);
    try {
      const th = threads.find((t) => t.key === activeKey);
      await api.sendChatMessage(th.account_id, activeKey, text);
      setReplyText("");
      openThread(activeKey);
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
    if (!(await confirm("Jalankan otomatisasi Chat Auto-Reply sekarang?"))) return;
    try {
      const res = await fetch("/api/run-automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "chat" }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Gagal memulai chat");
      toast.success("Chat Auto-Reply dijalankan");
    } catch (err) {
      toast.error("Error: " + err.message);
    }
  };

  const handleStopChat = async () => {
    if (!(await confirm("Hentikan bot Chat yang sedang berjalan?"))) return;
    try {
      await fetch("/api/stop-automation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "chat" }),
      });
      toast.success("Chat Auto-Reply dihentikan");
    } catch (err) {
      toast.error("Gagal menghentikan bot chat: " + err.message);
    }
  };

  const activeThread = threads.find((t) => t.key === activeKey);
  const visibleThreads = threads.filter((t) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${t.buyer} ${t.topic} ${t.last_message || ""}`.toLowerCase().includes(q);
  });

  return (
    <div className={styles.page}>
      <section
        className={`${styles.panel} ${styles.statusBar}`}
        aria-label="Status auto-balas chat"
      >
        <div className={styles.statusMain}>
          <span
            className={`${styles.statusDot} ${isRunningChat ? styles.statusDotOn : ""}`}
            aria-hidden="true"
          />
          <div>
            <div className={styles.statusTitle}>
              {isRunningChat ? "Auto-balas chat aktif" : "Auto-balas chat mati"}
            </div>
            <div className={styles.statusMeta}>
              {loadingAccounts
                ? "Memuat akun..."
                : `${accounts.filter((a) => isChatOn(a.id)).length}/${accounts.length} akun aktif`}
              {!loadingAccounts && lastSync ? ` · Diperbarui ${lastSync}` : ""}
            </div>
          </div>
        </div>
        <div className={styles.statusActions}>
          {(syncing || reading) && progress ? (
            <span className={styles.progressText}>{progress}</span>
          ) : null}
          <button
            type="button"
            className={`btn ${styles.compactButton}`}
            onClick={handleSync}
            disabled={syncing || reading}
            title="Ambil daftar chat terbaru untuk semua akun aktif"
          >
            <RefreshCw size={13} aria-hidden="true" />{" "}
            {syncing ? "Memuat..." : "Ambil Chat Terbaru"}
          </button>
          <button
            type="button"
            className={`btn ${styles.compactButton}`}
            onClick={handleFollowup}
            disabled={syncing || reading}
            title="Sapa ulang pembeli yang belum balas selama 2 hari (maks 2x)"
          >
            <Send size={13} aria-hidden="true" /> Follow-up
          </button>
          {isRunningChat ? (
            <button
              type="button"
              className={`btn btn-danger ${styles.compactButton}`}
              onClick={handleStopChat}
            >
              <Square size={13} fill="currentColor" aria-hidden="true" /> Matikan Auto
            </button>
          ) : (
            <button
              type="button"
              className={`btn btn-success ${styles.compactButton}`}
              onClick={handleStartChat}
              disabled={accounts.length === 0}
            >
              <Play size={13} fill="currentColor" aria-hidden="true" /> Jalankan Auto
            </button>
          )}
        </div>
      </section>

      <section className={`${styles.panel} ${styles.accountPanel}`} aria-label="Akun chat">
        <div className={styles.accountPanelHeader}>
          <span className={styles.sectionLabel}>Akun chat</span>
          <span className={styles.accountSummary}>
            {loadingAccounts
              ? "Memuat..."
              : `${accounts.filter((a) => isChatOn(a.id)).length} dari ${accounts.length} aktif`}
          </span>
        </div>
        <div className={styles.accountChips}>
          {loadingAccounts ? (
            <div className={styles.chipSkeletons} aria-label="Memuat akun chat">
              {[0, 1, 2, 3].map((i) => (
                <span key={i} className={styles.chipSkeleton} />
              ))}
            </div>
          ) : (
            accounts.map((a) => {
              const on = isChatOn(a.id);
              const active = accountId === a.id;
              return (
                <div
                  key={a.id}
                  className={`${styles.accountChip} ${active ? styles.accountChipActive : ""} ${on ? "" : styles.accountChipOff}`}
                >
                  <button
                    type="button"
                    className={styles.accountButton}
                    onClick={() => {
                      setAccountId(a.id);
                      setActiveKey("");
                      setQuery("");
                      loadThreads(a.id);
                    }}
                    aria-pressed={active}
                    title={`Buka thread ${a.fbName || a.name}`}
                  >
                    <span className={styles.accountName}>{a.fbName || a.name}</span>
                    <span className={styles.accountCount}>{counts[a.id] || 0}</span>
                  </button>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={on}
                    aria-label={`${on ? "Nonaktifkan" : "Aktifkan"} ronda chat ${a.fbName || a.name}`}
                    className={`${styles.chipSwitch} ${on ? styles.chipSwitchOn : ""}`}
                    onClick={() => toggleChatAccount(a.id)}
                    title={on ? "Nonaktifkan auto-balas akun ini" : "Aktifkan auto-balas akun ini"}
                  >
                    <span className={styles.chipKnob} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>

      <div className={styles.chatGrid}>
        <ChatThreadList
          threads={visibleThreads}
          loading={loadingThreads}
          query={query}
          onQueryChange={setQuery}
          activeKey={activeKey}
          disabled={false}
          onSelectThread={openThread}
        />

        <ChatConversation
          activeThread={activeThread}
          activeKey={activeKey}
          messages={messages}
          drafts={drafts}
          msgBoxRef={msgBoxRef}
          reading={reading}
          syncing={syncing}
          sending={sending}
          generatingReply={generatingReply}
          maxThreads={CHAT_MAX_THREADS}
          replyText={replyText}
          onReplyTextChange={setReplyText}
          onLoadHistory={openThread}
          onReadAll={handleReadAll}
          onGenerateReply={handleGenerateReply}
          onSend={handleSend}
        />
      </div>

      {isRunningChat ? (
        <div className={styles.runningFooter}>
          <Activity size={15} className="animate-pulse" aria-hidden="true" /> Bot sedang memantau
          inbox...
        </div>
      ) : null}
    </div>
  );
}
