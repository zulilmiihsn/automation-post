import { useState, useEffect, useRef, useCallback } from "react";
import {
  Play,
  Square,
  Activity,
  RefreshCw,
  Send,
  Sparkles,
  Bot,
  Inbox,
  MessageSquare,
} from "lucide-react";
import { api } from "../services/api";
import { useToast } from "../components/ToastContext";
import { useConfirm } from "../components/ConfirmContext";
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
          // Otomatis muat dari FB saat dibuka pertama
          setReading(true);
          try {
            const read = await api.readChatThread(key);
            if (read.complete === false)
              toast.error(
                `${read.ambiguous} pesan dilewati: pengirim tidak pasti. Riwayat belum lengkap.`,
              );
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
        if (streamData.type === "status" && streamData.mode === "chat")
          setIsRunningChat(streamData.isRunning);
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
      toast.success(next.has(String(id)) ? "Akun ikut ronda chat" : "Akun stop, tanpa browser");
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
        `Borong isi maks ${CHAT_AGENT_MAX_THREADS} thread per akun, ${targets.length} akun. Semua ditandai dibaca, makan menit.`,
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
            if (read.complete === false)
              toast.error(
                `Riwayat ${t.buyer} belum lengkap: ${read.ambiguous} pesan ambigu dilewati.`,
              );
          } catch (e) {
            toast.error(`Gagal ${t.buyer}: ` + e.message);
          }
        }
      }
      toast.success("Borong selesai");
      loadThreads(accountId);
      if (activeKey) openThread(activeKey);
    } finally {
      setReading(false);
      setProgress("");
    }
  };

  const handleFollowup = async () => {
    if (!(await confirm("Follow-up thread sunyi 2 hari (maks 2 per thread)?"))) return;
    setSyncing(true);
    try {
      const r = await api.runChatFollowup(accountId || undefined);
      const n = (r.results || []).filter((x) => x.status === "submitted").length;
      if (r.uncertain) {
        toast.error(
          `Follow-up dihentikan: hasil ambigu. ${n} submit diamati; jangan kirim ulang sebelum diperiksa.`,
        );
      } else {
        toast.success(`${n} submit follow-up diamati; pengiriman belum terverifikasi.`);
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
    if (!(await confirm(`Kirim pesan ke thread ini?`))) return;
    setSending(true);
    try {
      const th = threads.find((t) => t.key === activeKey);
      await api.sendChatMessage(th.account_id, activeKey, text);
      openThread(activeKey);
      toast.success("Submit diamati; periksa pesan di Facebook sebelum mengirim lagi.");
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
    const counts = new Map();
    const selected = [];
    for (const item of items) {
      const id = String(item.account_id || item.accountId);
      const count = counts.get(id) || 0;
      if (count >= limitPerAccount) continue;
      counts.set(id, count + 1);
      selected.push(item);
    }

    const drafts = [];
    for (let i = 0; i < selected.length; i++) {
      const item = selected[i];
      setAgentProgress(`Buat draft ${i + 1}/${selected.length}: ${item.buyer}...`);
      try {
        const result = await api.generateChatReply(item.key, replyEngine);
        if (result?.reply) {
          drafts.push({
            ...item,
            draft: result.reply,
            engine: result.engine || replyEngine,
          });
        }
      } catch (e) {
        toast.error(`Draft ${item.buyer}: ` + e.message);
      }
    }
    return drafts;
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
          const drafts = await createDrafts(candidates, step.limitPerAccount);
          setAgentDrafts((prev) => {
            const next = new Map(prev.map((item) => [item.key, item]));
            for (const draft of drafts) next.set(draft.key, draft);
            return [...next.values()];
          });
          if (drafts.length > 0)
            toast.success(`${drafts.length} draft siap. Pilih yang mau dikirim.`);
          else toast.success("Tidak ada draft baru.");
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
      toast.success(`${sent} submit diamati; periksa di Facebook sebelum mengirim lagi.`);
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
              {isRunningChat ? "Ronda chat berjalan" : "Ronda chat berhenti"}
            </div>
            <div className={styles.statusMeta}>
              {loadingAccounts
                ? "Memuat akun..."
                : `${accounts.filter((a) => isChatOn(a.id)).length}/${accounts.length} akun aktif`}
              {!loadingAccounts && lastSync ? ` · Sinkron ${lastSync}` : ""}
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
            disabled={syncing || reading || agentRunning || agentSending}
            title="Segarkan daftar semua akun aktif (isi pesan saat thread dibuka)"
          >
            <RefreshCw size={13} /> {syncing ? "Jalan..." : "Segarkan semua"}
          </button>
          <button
            type="button"
            className={`btn ${styles.compactButton}`}
            onClick={handleFollowup}
            disabled={syncing || reading || agentRunning || agentSending}
            title="Sapa thread sunyi 2 hari, maks 2 per thread"
          >
            <Send size={13} /> Follow-up
          </button>
          {isRunningChat ? (
            <button
              type="button"
              className={`btn btn-danger ${styles.compactButton}`}
              onClick={handleStopChat}
            >
              <Square size={13} fill="currentColor" /> Stop
            </button>
          ) : (
            <button
              type="button"
              className={`btn btn-success ${styles.compactButton}`}
              onClick={handleStartChat}
              disabled={accounts.length === 0 || agentRunning || agentSending}
            >
              <Play size={13} fill="currentColor" /> Jalan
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
                      if (agentRunning || agentSending) return;
                      setAccountId(a.id);
                      setActiveKey("");
                      setQuery("");
                      loadThreads(a.id);
                    }}
                    disabled={agentRunning || agentSending}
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

      <section
        className={`${styles.panel} ${styles.agentPanel}`}
        aria-labelledby="chat-agent-title"
      >
        <div className={styles.agentHeader}>
          <div className={styles.agentHeading}>
            <div className={styles.agentTitle} id="chat-agent-title">
              <Bot size={16} /> Chat Agent
            </div>
            <p className={styles.agentDescription}>
              Tulis instruksi bebas. Agent hanya membaca dan membuat draft; kirim setelah kamu
              setujui.
            </p>
          </div>
          <div className={styles.agentControls}>
            <label className={styles.engineLabel} htmlFor="chat-agent-engine">
              Engine
            </label>
            <select
              id="chat-agent-engine"
              className={styles.select}
              value={replyEngine}
              onChange={(e) => changeReplyEngine(e.target.value)}
              disabled={agentPlanning || agentRunning || agentSending}
              title="Engine untuk planner dan draft"
            >
              {CHAT_REPLY_ENGINES.map((engine) => (
                <option key={engine.id} value={engine.id}>
                  {engine.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className={styles.agentInputRow}>
          <input
            type="text"
            className={styles.textInput}
            value={agentInstruction}
            onChange={(e) => setAgentInstruction(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") handlePlanAgent();
            }}
            maxLength={1000}
            placeholder={`Contoh: baca ${CHAT_AGENT_MAX_THREADS} chat terakhir tiap akun, lalu buat draft yang belum dibalas`}
            disabled={agentPlanning || agentRunning || agentSending}
            aria-label="Instruksi chat agent"
          />
          <button
            type="button"
            className={`btn ${styles.primaryAction}`}
            onClick={handlePlanAgent}
            disabled={agentPlanning || agentRunning || agentSending || !agentInstruction.trim()}
          >
            <Sparkles size={13} /> {agentPlanning ? "Merencanakan..." : "Rencanakan"}
          </button>
        </div>

        {agentPlan ? (
          <div className={styles.planSection}>
            <div className={styles.planHeader}>
              <div className={styles.planSummary}>
                <span className={styles.planLabel}>Rencana</span>
                {agentPlan.summary || "(tanpa ringkasan)"}
              </div>
              <div className={styles.planActions}>
                <button
                  type="button"
                  className={`btn btn-success ${styles.compactButton}`}
                  onClick={handleRunAgent}
                  disabled={agentRunning || agentSending || agentPlan.steps.length === 0}
                >
                  <Play size={13} fill="currentColor" />{" "}
                  {agentRunning ? "Jalan..." : "Jalankan Plan"}
                </button>
                <button
                  type="button"
                  className={`btn ${styles.compactButton}`}
                  onClick={clearAgentPlan}
                  disabled={agentRunning || agentSending}
                >
                  Batal
                </button>
              </div>
            </div>

            {agentPlan.steps.length === 0 ? (
              <div className={styles.progressNote}>
                Tidak ada langkah yang didukung dari instruksi itu.
              </div>
            ) : (
              <div className={styles.planSteps}>
                {agentPlan.steps.map((step, index) => (
                  <div key={`${step.action}-${index}`} className={styles.planStep}>
                    <span className={styles.stepNumber}>{index + 1}</span>
                    <span>
                      <strong>{CHAT_AGENT_ACTIONS[step.action] || step.action}</strong> ·{" "}
                      {stepAccountNames(step)} · maks {step.limitPerAccount} thread/akun
                    </span>
                  </div>
                ))}
              </div>
            )}

            {agentProgress ? <div className={styles.progressNote}>{agentProgress}</div> : null}
          </div>
        ) : null}

        {agentUnanswered.length > 0 ? (
          <div className={styles.unansweredNote}>
            <span className={styles.unansweredLabel}>Belum dibalas ({agentUnanswered.length})</span>
            <span>
              {agentUnanswered
                .slice(0, 8)
                .map((item) => `${item.buyer} (${item.accountName})`)
                .join(" · ")}
              {agentUnanswered.length > 8 ? " · ..." : ""}
            </span>
          </div>
        ) : null}

        {agentDrafts.length > 0 ? (
          <div className={styles.draftsSection}>
            <div className={styles.draftsHeader}>
              <div className={styles.draftsTitle}>
                Draft siap <span className={styles.draftCount}>({agentDrafts.length})</span>{" "}
                <span className={styles.draftWarning}>belum terkirim</span>
              </div>
              <button
                type="button"
                className={`btn ${styles.compactButton}`}
                onClick={toggleAllAgentDrafts}
                disabled={agentSending}
              >
                {allAgentDraftsSelected ? "Kosongkan pilihan" : "Pilih semua"}
              </button>
            </div>

            <div className={styles.draftList}>
              {agentDrafts.map((item) => {
                const selected = agentSelected.has(item.key);
                return (
                  <label
                    key={item.key}
                    className={`${styles.draftCard} ${selected ? styles.draftCardSelected : ""}`}
                  >
                    <input
                      type="checkbox"
                      className={styles.draftCheckbox}
                      checked={selected}
                      onChange={() => toggleAgentDraft(item.key)}
                      disabled={agentSending}
                    />
                    <div className={styles.draftContent}>
                      <div className={styles.draftMeta}>
                        {item.buyer}{" "}
                        <span>
                          · {item.topic} · {item.accountName}
                        </span>
                      </div>
                      <div className={styles.draftText}>{item.draft}</div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className={styles.draftFooter}>
              <span className={styles.draftFooterText}>
                {selectedAgentDrafts.length} dipilih. Kirim hanya setelah kamu setujui.
              </span>
              <button
                type="button"
                className={`btn btn-success ${styles.compactButton}`}
                onClick={handleSendAgentDrafts}
                disabled={agentSending || selectedAgentDrafts.length === 0}
              >
                <Send size={13} /> {agentSending ? "Mengirim..." : "Kirim yang disetujui"}
              </button>
            </div>
          </div>
        ) : null}
      </section>

      <div className={styles.chatGrid}>
        <section className={`${styles.panel} ${styles.threadPanel}`} aria-label="Daftar thread">
          <div className={styles.threadHeader}>
            <div className={styles.panelTitle}>
              <MessageSquare size={15} /> Thread
            </div>
            <span className={styles.threadCount}>{visibleThreads.length}</span>
          </div>
          <div className={styles.searchWrap}>
            <input
              type="search"
              className={styles.searchInput}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari pembeli / produk..."
              aria-label="Cari thread"
            />
          </div>
          <div className={styles.threadList}>
            {visibleThreads.length === 0 ? (
              <div className={styles.threadEmpty}>
                {loadingThreads ? "Memuat thread..." : "Belum ada thread. Klik Segarkan."}
              </div>
            ) : null}
            {visibleThreads.map((t) => (
              <button
                type="button"
                key={t.key}
                className={`${styles.threadItem} ${activeKey === t.key ? styles.threadItemActive : ""}`}
                onClick={() => {
                  if (!agentRunning && !agentSending) openThread(t.key);
                }}
                disabled={agentRunning || agentSending}
              >
                <div className={styles.threadTop}>
                  <span className={styles.threadBuyer}>{t.buyer}</span>
                  <span className={styles.threadTopic}>· {t.topic}</span>
                </div>
                <div className={styles.threadPreview}>{t.last_message || "Belum ada pesan"}</div>
              </button>
            ))}
          </div>
        </section>

        <section className={`${styles.panel} ${styles.conversation}`} aria-label="Percakapan">
          {!activeThread ? (
            <div className={styles.emptyConversation}>
              <span className={styles.emptyIcon} aria-hidden="true">
                <Inbox size={20} />
              </span>
              <h2 className={styles.emptyTitle}>Pilih thread</h2>
              <p className={styles.emptyText}>
                Buka salah satu percakapan di kiri untuk melihat riwayat dan membalas manual.
              </p>
            </div>
          ) : (
            <>
              <header className={styles.conversationHeader}>
                <div>
                  <h2 className={styles.conversationTitle}>{activeThread.buyer}</h2>
                  <div className={styles.conversationTopic}>{activeThread.topic}</div>
                </div>
              </header>

              <div ref={msgBoxRef} className={styles.conversationBody}>
                {messages.length === 0 ? (
                  <div className={styles.emptyMessages}>
                    <span className={styles.emptyIcon} aria-hidden="true">
                      <Inbox size={20} />
                    </span>
                    <h3 className={styles.emptyTitle}>Belum ada riwayat tersimpan</h3>
                    <p className={styles.emptyText}>
                      Balasan bot akan tercatat di sini. Muat riwayat dari Facebook untuk mulai
                      membalas.
                    </p>
                    <div className={styles.emptyActions}>
                      <button
                        type="button"
                        className={`btn ${styles.compactButton}`}
                        onClick={() => openThread(activeKey)}
                        disabled={reading || syncing || agentRunning || agentSending}
                      >
                        {reading ? "Membuka thread..." : "Muat riwayat dari FB"}
                      </button>
                      <button
                        type="button"
                        className={`btn ${styles.compactButton}`}
                        onClick={handleReadAll}
                        disabled={reading || syncing || agentRunning || agentSending}
                      >
                        {reading
                          ? "Borong jalan..."
                          : `Borong semua isi (maks ${CHAT_AGENT_MAX_THREADS})`}
                      </button>
                    </div>
                  </div>
                ) : null}

                {messages.map((m) =>
                  m.sender === "system" ? (
                    <div key={m.id} className={styles.systemMessage}>
                      {m.text}
                    </div>
                  ) : (
                    <div
                      key={m.id}
                      className={`${styles.messageRow} ${m.sender === "buyer" ? styles.messageBuyer : styles.messageOutgoing}`}
                    >
                      <div className={styles.messageMeta}>
                        {m.sender === "buyer" ? "Pembeli" : m.sender === "bot" ? "Bot" : "Kamu"}
                      </div>
                      <div
                        className={`${styles.messageBubble} ${m.sender === "buyer" ? styles.bubbleBuyer : m.sender === "bot" ? styles.bubbleBot : styles.bubbleManual}`}
                      >
                        {m.text}
                      </div>
                      {m.sent_at ? <div className={styles.messageTime}>{m.sent_at}</div> : null}
                    </div>
                  ),
                )}

                {drafts.map((d) => (
                  <div key={"d" + d.id} className={styles.draftBubble}>
                    <div className={styles.draftBubbleLabel}>Draf bot · pending</div>
                    {d.draft}
                  </div>
                ))}
              </div>

              <div className={styles.composer}>
                <div className={styles.composerTools}>
                  <span className={styles.composerLabel}>Balas dengan</span>
                  <select
                    className={styles.select}
                    value={replyEngine}
                    onChange={(e) => changeReplyEngine(e.target.value)}
                    disabled={agentPlanning || agentRunning || agentSending}
                    aria-label="Engine balasan"
                  >
                    {CHAT_REPLY_ENGINES.map((engine) => (
                      <option key={engine.id} value={engine.id}>
                        {engine.label}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={`btn ${styles.compactButton}`}
                    onClick={handleGenerateReply}
                    disabled={generatingReply || !activeKey || agentRunning || agentSending}
                    title="Buat draft tanpa mengirim"
                  >
                    <Sparkles size={13} /> {generatingReply ? "Membuat..." : "Generate Draft"}
                  </button>
                  <span className={styles.composerHint}>Draft tidak dikirim otomatis.</span>
                </div>
                <div className={styles.composerInputRow}>
                  <input
                    type="text"
                    className={styles.composerInput}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleSend();
                    }}
                    placeholder="Draft atau balasan manual..."
                    aria-label="Draft atau balasan manual"
                  />
                  <button
                    type="button"
                    className={`btn btn-success ${styles.sendButton}`}
                    onClick={handleSend}
                    disabled={sending || !replyText.trim() || agentRunning || agentSending}
                  >
                    <Send size={14} /> Kirim
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>

      {isRunningChat ? (
        <div className={styles.runningFooter}>
          <Activity size={15} className="animate-pulse" /> Bot sedang memantau inbox...
        </div>
      ) : null}
    </div>
  );
}
