import { useState, useEffect, useRef, useCallback } from "react";
import { Play, Square, Activity, RefreshCw, Send } from "lucide-react";
import { api } from "../services/api";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";
import ChatAgentPanel from "../components/chat/ChatAgentPanel";
import ChatThreadList from "../components/chat/ChatThreadList";
import ChatConversation from "../components/chat/ChatConversation";
import styles from "./ChatDashboard.module.css";

const CHAT_REPLY_ENGINES = [
  { id: "api", label: "API (Groq/NVIDIA)" },
  { id: "opencode", label: "OpenCode" },
  { id: "claude", label: "Claude Code" },
  { id: "codex", label: "Codex" },
];
const CHAT_ENGINE_STORAGE_KEY = "chat-reply-engine";
const CHAT_AGENT_MAX_THREADS = 30;
const CHAT_AGENT_ACTIONS = {
  read_threads: "Baca thread",
  list_unanswered: "Cari belum dibalas",
  draft_replies: "Buat draft",
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mergeThreadsByKey = (current, incoming) => {
  const merged = new Map(current.map((thread) => [thread.key, thread]));
  for (const thread of incoming) merged.set(thread.key, thread);
  return [...merged.values()];
};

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
  const [replyEngine, setReplyEngine] = useState(() => {
    try {
      const saved = localStorage.getItem(CHAT_ENGINE_STORAGE_KEY);
      return CHAT_REPLY_ENGINES.some((engine) => engine.id === saved) ? saved : "api";
    } catch {
      return "api";
    }
  });
  const [progress, setProgress] = useState("");
  const [lastSync, setLastSync] = useState("");
  const [agentInstruction, setAgentInstruction] = useState("");
  const [agentPlan, setAgentPlan] = useState(null);
  const [agentPlanAccounts, setAgentPlanAccounts] = useState([]);
  const [agentPlanning, setAgentPlanning] = useState(false);
  const [agentRunning, setAgentRunning] = useState(false);
  const [agentProgress, setAgentProgress] = useState("");
  const [agentUnanswered, setAgentUnanswered] = useState([]);
  const [agentDrafts, setAgentDrafts] = useState([]);
  const [agentSelected, setAgentSelected] = useState(() => new Set());
  const [agentSending, setAgentSending] = useState(false);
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
    if (syncing || reading || agentRunning || agentSending) return;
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
    if (targets.length === 0 || syncing || agentRunning || agentSending) return;
    if (
      !(await confirm(
        `Ambil isi chat dari maks ${CHAT_AGENT_MAX_THREADS} percakapan per akun (${targets.length} akun)? Semua chat akan terbaca dan butuh beberapa menit, lanjut?`,
      ))
    )
      return;
    setReading(true);
    try {
      for (let i = 0; i < targets.length; i++) {
        const a = targets[i];
        setProgress(`Sinkron ${i + 1}/${targets.length} ${a.fbName || a.name}...`);
        try {
          await api.syncChatInbox(a.id, CHAT_AGENT_MAX_THREADS);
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
        const recent = (rows || []).slice(0, CHAT_AGENT_MAX_THREADS);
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
    if (!text || !activeKey || agentRunning || agentSending) return;
    if (!(await confirm("Kirim pesan ke thread ini?"))) return;
    setSending(true);
    try {
      const th = threads.find((t) => t.key === activeKey);
      await api.sendChatMessage(th.account_id, activeKey, text);
      openThread(activeKey);
      toast.success("Pesan sudah dikirim; cek di Facebook untuk pastikan masuk.");
    } catch (err) {
      toast.error("Gagal kirim: " + err.message);
    } finally {
      setSending(false);
    }
  };

  const handleGenerateReply = async () => {
    if (!activeKey || generatingReply || agentRunning || agentSending) return;
    setGeneratingReply(true);
    try {
      const result = await api.generateChatReply(activeKey, replyEngine);
      if (result?.reply) setReplyText(result.reply);
      const label =
        CHAT_REPLY_ENGINES.find((engine) => engine.id === replyEngine)?.label || replyEngine;
      toast.success(`Draft ${label} siap. Belum terkirim.`);
    } catch (err) {
      toast.error("Gagal buat draft: " + err.message);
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

  const changeReplyEngine = (next) => {
    setReplyEngine(next);
    try {
      localStorage.setItem(CHAT_ENGINE_STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  };

  const agentAccountName = (id) => {
    const fromPlan = agentPlanAccounts.find((a) => String(a.id) === String(id));
    if (fromPlan) return fromPlan.name;
    const account = accounts.find((a) => String(a.id) === String(id));
    return account?.fbName || account?.name || String(id);
  };

  const stepAccountNames = (step) => step.accountIds.map(agentAccountName).join(", ");

  const collectUnanswered = async (targets, limitPerAccount = CHAT_AGENT_MAX_THREADS) => {
    const found = [];
    let checked = 0;
    for (const account of targets) {
      let rows;
      try {
        rows = await api.getChatThreads({ accountId: account.id, limit: 50 });
      } catch (e) {
        toast.error(`Gagal daftar ${account.fbName || account.name}: ` + e.message);
        continue;
      }
      for (const thread of (rows || []).slice(0, limitPerAccount)) {
        checked++;
        setAgentProgress(`Periksa ${checked} thread...`);
        try {
          const data = await api.getChatMessages(thread.key);
          const last = [...(data.messages || [])].reverse().find((m) => m.sender !== "system");
          if (last?.sender === "buyer") {
            found.push({
              ...thread,
              accountId: account.id,
              accountName: account.fbName || account.name,
            });
          }
        } catch (e) {
          toast.error(`Gagal periksa ${thread.buyer}: ` + e.message);
        }
      }
    }
    return found;
  };

  const readPlanStep = async (targets, limitPerAccount = CHAT_AGENT_MAX_THREADS) => {
    const found = [];
    for (let i = 0; i < targets.length; i++) {
      const account = targets[i];
      const accountLabel = account.fbName || account.name;
      setAgentProgress(`Sinkron ${i + 1}/${targets.length} ${accountLabel}...`);
      try {
        await api.syncChatInbox(account.id, limitPerAccount);
      } catch (e) {
        toast.error(`Gagal sinkron ${accountLabel}: ` + e.message);
      }

      let rows;
      try {
        rows = await api.getChatThreads({ accountId: account.id, limit: 50 });
      } catch (e) {
        toast.error(`Gagal daftar ${accountLabel}: ` + e.message);
        continue;
      }

      const recent = (rows || []).slice(0, limitPerAccount);
      for (let j = 0; j < recent.length; j++) {
        const thread = recent[j];
        setAgentProgress(`Baca ${accountLabel} ${j + 1}/${recent.length}: ${thread.buyer}...`);
        try {
          const read = await api.readChatThread(thread.key);
          if (read.complete === false) {
            toast.error(
              `Lewati ${thread.buyer}: riwayat mengandung pesan dengan pengirim tidak pasti.`,
            );
            continue;
          }
        } catch (e) {
          toast.error(`Gagal baca ${thread.buyer}: ` + e.message);
          continue;
        }
        try {
          const data = await api.getChatMessages(thread.key);
          const last = [...(data.messages || [])].reverse().find((m) => m.sender !== "system");
          if (last?.sender === "buyer") {
            found.push({
              ...thread,
              accountId: account.id,
              accountName: accountLabel,
            });
          }
        } catch (e) {
          toast.error(`Gagal periksa ${thread.buyer}: ` + e.message);
        }
      }
    }
    return found;
  };

  const createDrafts = async (items, limitPerAccount = CHAT_AGENT_MAX_THREADS) => {
    const accountCounts = new Map();
    const selected = [];
    for (const item of items) {
      const id = String(item.account_id || item.accountId);
      const count = accountCounts.get(id) || 0;
      if (count >= limitPerAccount) continue;
      accountCounts.set(id, count + 1);
      selected.push(item);
    }

    const created = [];
    for (let i = 0; i < selected.length; i++) {
      const item = selected[i];
      setAgentProgress(`Buat draft ${i + 1}/${selected.length}: ${item.buyer}...`);
      try {
        const result = await api.generateChatReply(item.key, replyEngine);
        if (result?.reply) {
          created.push({
            ...item,
            draft: result.reply,
            engine: result.engine || replyEngine,
          });
        }
      } catch (e) {
        toast.error(`Draft ${item.buyer}: ` + e.message);
      }
    }
    return created;
  };

  const handlePlanAgent = async () => {
    const instruction = agentInstruction.trim();
    if (!instruction || agentPlanning) return;
    if (
      agentDrafts.length > 0 &&
      !(await confirm("Rencana baru akan menghapus draft yang belum dikirim. Lanjut?"))
    )
      return;
    setAgentPlanning(true);
    setAgentPlan(null);
    setAgentPlanAccounts([]);
    setAgentUnanswered([]);
    setAgentDrafts([]);
    setAgentSelected(new Set());
    setAgentProgress("");
    try {
      const data = await api.planChatAgent(instruction, replyEngine);
      setAgentPlan(data.plan);
      setAgentPlanAccounts(data.accounts || []);
      if ((data.plan?.steps || []).length === 0) {
        toast.success(data.plan?.summary || "Instruksi belum bisa dijadikan langkah.");
      } else {
        toast.success("Rencana siap. Periksa lalu jalankan.");
      }
    } catch (err) {
      toast.error("Gagal merencanakan: " + err.message);
    } finally {
      setAgentPlanning(false);
    }
  };

  const handleRunAgent = async () => {
    if (!agentPlan || agentRunning || agentSending) return;
    const accountList = [...new Set(agentPlan.steps.flatMap((step) => step.accountIds))]
      .map(agentAccountName)
      .join(", ");
    const willRead = agentPlan.steps.some((step) => step.action === "read_threads");
    const readWarning = willRead ? "Membaca inbox menandai pesan dibaca. " : "";
    if (
      !(await confirm(
        `Jalankan rencana agent untuk ${accountList || "akun terpilih"}? ${readWarning}Tidak ada pesan yang dikirim.`,
      ))
    )
      return;
    setAgentRunning(true);
    setAgentProgress("Menyiapkan...");
    let unanswered = [];
    try {
      for (const step of agentPlan.steps) {
        const targets = accounts.filter((a) => step.accountIds.includes(String(a.id)));
        if (targets.length === 0) {
          toast.error("Akun pada rencana tidak ditemukan.");
          continue;
        }

        if (step.action === "read_threads") {
          const found = await readPlanStep(targets, step.limitPerAccount);
          unanswered = mergeThreadsByKey(unanswered, found);
          setAgentUnanswered(unanswered);
        } else if (step.action === "list_unanswered") {
          const found = await collectUnanswered(targets, step.limitPerAccount);
          unanswered = mergeThreadsByKey(unanswered, found);
          setAgentUnanswered(unanswered);
          toast.success(`${found.length} thread belum dibalas.`);
        } else if (step.action === "draft_replies") {
          const found = await collectUnanswered(targets, step.limitPerAccount);
          unanswered = mergeThreadsByKey(unanswered, found);
          setAgentUnanswered(unanswered);
          const targetIds = new Set(targets.map((account) => String(account.id)));
          const candidates = unanswered.filter((item) =>
            targetIds.has(String(item.accountId || item.account_id)),
          );
          const created = await createDrafts(candidates, step.limitPerAccount);
          setAgentDrafts((prev) => {
            const next = new Map(prev.map((item) => [item.key, item]));
            for (const draft of created) next.set(draft.key, draft);
            return [...next.values()];
          });
          if (created.length > 0) {
            toast.success(`${created.length} draft siap. Pilih yang mau dikirim.`);
          } else {
            toast.success("Tidak ada draft baru.");
          }
        }
      }
      if (agentPlan.steps.length === 0) {
        toast.success(agentPlan.summary || "Tidak ada langkah untuk dijalankan.");
      }
      loadThreads(accountId);
    } catch (err) {
      toast.error("Agent gagal: " + err.message);
    } finally {
      setAgentRunning(false);
      setAgentProgress("");
    }
  };

  const toggleAgentDraft = (key) => {
    setAgentSelected((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectedAgentDrafts = agentDrafts.filter((item) => agentSelected.has(item.key));
  const allAgentDraftsSelected =
    agentDrafts.length > 0 && agentDrafts.every((item) => agentSelected.has(item.key));

  const toggleAllAgentDrafts = () => {
    setAgentSelected(
      allAgentDraftsSelected ? new Set() : new Set(agentDrafts.map((item) => item.key)),
    );
  };

  const handleSendAgentDrafts = async () => {
    const selected = selectedAgentDrafts;
    if (selected.length === 0 || agentSending) return;
    const accountNames = [...new Set(selected.map((item) => item.accountName))].join(", ");
    if (
      !(await confirm(
        `Kirim ${selected.length} balasan live lewat ${accountNames}? Ini aksi Facebook dan tidak bisa dibatalkan.`,
      ))
    )
      return;

    setAgentSending(true);
    let sent = 0;
    try {
      for (let i = 0; i < selected.length; i++) {
        const item = selected[i];
        setAgentProgress(`Kirim ${i + 1}/${selected.length}: ${item.buyer}...`);
        try {
          await api.sendChatMessage(item.account_id || item.accountId, item.key, item.draft);
          sent++;
          if (item.key === activeKey) openThread(item.key, true);
        } catch (e) {
          toast.error(`Gagal kirim ke ${item.buyer}: ` + e.message);
          if (["CHAT_SUBMIT_UNCERTAIN", "CHAT_ATTEMPT_BLOCKED"].includes(e.code)) break;
        }
        if (i < selected.length - 1) await sleep(3000);
      }
    } finally {
      setAgentSending(false);
      setAgentProgress("");
    }
    if (sent > 0) {
      toast.success(`${sent} pesan dikirim; cek di Facebook untuk pastikan masuk.`);
      loadThreads(accountId);
    }
  };

  const clearAgentPlan = () => {
    if (agentRunning || agentSending) return;
    setAgentPlan(null);
    setAgentPlanAccounts([]);
    setAgentProgress("");
    setAgentUnanswered([]);
    setAgentDrafts([]);
    setAgentSelected(new Set());
  };

  const activeThread = threads.find((t) => t.key === activeKey);
  const visibleThreads = threads.filter((t) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return `${t.buyer} ${t.topic} ${t.last_message || ""}`.toLowerCase().includes(q);
  });
  const agentBusy = agentRunning || agentSending;

  return (
    <div className={styles.page}>
      <section className={`${styles.panel} ${styles.statusBar}`} aria-label="Status chat agent">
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
            disabled={syncing || reading || agentBusy}
            title="Ambil daftar chat terbaru untuk semua akun aktif"
          >
            <RefreshCw size={13} aria-hidden="true" />{" "}
            {syncing ? "Memuat..." : "Ambil Chat Terbaru"}
          </button>
          <button
            type="button"
            className={`btn ${styles.compactButton}`}
            onClick={handleFollowup}
            disabled={syncing || reading || agentBusy}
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
              disabled={accounts.length === 0 || agentBusy}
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
                      if (agentBusy) return;
                      setAccountId(a.id);
                      setActiveKey("");
                      setQuery("");
                      loadThreads(a.id);
                    }}
                    disabled={agentBusy}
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
                    title={on ? "Nonaktifkan ronda akun ini" : "Aktifkan ronda akun ini"}
                  >
                    <span className={styles.chipKnob} />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>

      <ChatAgentPanel
        replyEngines={CHAT_REPLY_ENGINES}
        replyEngine={replyEngine}
        onChangeReplyEngine={changeReplyEngine}
        maxThreads={CHAT_AGENT_MAX_THREADS}
        actionLabels={CHAT_AGENT_ACTIONS}
        instruction={agentInstruction}
        onInstructionChange={setAgentInstruction}
        plan={agentPlan}
        planning={agentPlanning}
        running={agentRunning}
        sending={agentSending}
        progress={agentProgress}
        unanswered={agentUnanswered}
        drafts={agentDrafts}
        selectedKeys={agentSelected}
        selectedDraftsCount={selectedAgentDrafts.length}
        allDraftsSelected={allAgentDraftsSelected}
        stepAccountNames={stepAccountNames}
        onPlan={handlePlanAgent}
        onRun={handleRunAgent}
        onClearPlan={clearAgentPlan}
        onToggleDraft={toggleAgentDraft}
        onToggleAllDrafts={toggleAllAgentDrafts}
        onSendDrafts={handleSendAgentDrafts}
      />

      <div className={styles.chatGrid}>
        <ChatThreadList
          threads={visibleThreads}
          loading={loadingThreads}
          query={query}
          onQueryChange={setQuery}
          activeKey={activeKey}
          disabled={agentBusy}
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
          agentBusy={agentBusy}
          agentPlanning={agentPlanning}
          maxThreads={CHAT_AGENT_MAX_THREADS}
          replyEngines={CHAT_REPLY_ENGINES}
          replyEngine={replyEngine}
          onChangeReplyEngine={changeReplyEngine}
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
