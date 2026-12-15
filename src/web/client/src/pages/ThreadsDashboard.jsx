import { useState } from "react";
import { Search, MessageCircle } from "lucide-react";
import ThreadsAgentPanel from "../components/ThreadsAgentPanel";
import ThreadsInteractionHistory from "../components/ThreadsInteractionHistory";
import ThreadsSearchModal from "../components/ThreadsSearchModal";
import ThreadsConversationModal from "../components/ThreadsConversationModal";
import ThreadsDmPanel from "../components/threads/ThreadsDmPanel";
import styles from "./ThreadsDashboard.module.css";

export default function ThreadsDashboard({ automation, onManageAccounts }) {
  const [tab, setTab] = useState("agent");
  const [reader, setReader] = useState(null);
  const unavailable = !automation?.ready || Boolean(automation?.status?.isAnyRunning);

  return (
    <section aria-label="Threads" className={styles.threads}>
      <div className={styles.workspaceNav}>
        <div role="group" aria-label="Bagian Threads" className={styles.tabs}>
          <button type="button" aria-pressed={tab === "agent"} onClick={() => setTab("agent")}>
            Agent
          </button>
          <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}>
            Riwayat
          </button>
          <button type="button" aria-pressed={tab === "dm"} onClick={() => setTab("dm")}>
            DM
          </button>
        </div>

        <div className={styles.toolbarRight}>
          <div className={styles.readerActions} aria-label="Alat baca Threads">
            <button type="button" disabled={unavailable} onClick={() => setReader("feed")}>
              <Search size={14} strokeWidth={1.7} aria-hidden="true" /> Baca Threads
            </button>
            <button type="button" disabled={unavailable} onClick={() => setReader("conversation")}>
              <MessageCircle size={14} strokeWidth={1.7} aria-hidden="true" /> Baca Percakapan
            </button>
          </div>
          <div className={styles.specPills} aria-label="Jalur publish Threads">
            <span title="Playwright browser lokal aktif di dashboard">Playwright</span>
            <span title="Cloudflare Worker API resmi via scripts/push-threads.js">Worker CLI</span>
          </div>
        </div>
      </div>

      <div hidden={tab !== "agent"} className={styles.platformPane}>
        <ThreadsAgentPanel automation={automation} onManageAccounts={onManageAccounts} />
      </div>
      {tab === "history" && <ThreadsInteractionHistory />}
      {tab === "dm" && <ThreadsDmPanel disabled={unavailable} />}
      {reader === "feed" && (
        <ThreadsSearchModal source="feed" onClose={() => setReader(null)} busy={unavailable} />
      )}
      {reader === "conversation" && (
        <ThreadsConversationModal onClose={() => setReader(null)} busy={unavailable} />
      )}
    </section>
  );
}
