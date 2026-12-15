import { useState } from "react";
import { Search, MessageCircle } from "lucide-react";
import ThreadsAgentPanel from "../components/ThreadsAgentPanel";
import ThreadsInteractionHistory from "../components/ThreadsInteractionHistory";
import ThreadsSearchModal from "../components/ThreadsSearchModal";
import ThreadsConversationModal from "../components/ThreadsConversationModal";
import ThreadsDmPanel from "../components/threads/ThreadsDmPanel";
import styles from "./ThreadsDashboard.module.css";

const THREADS_TABS = [
  { id: "agent", label: "Agent" },
  { id: "history", label: "Riwayat" },
  { id: "dm", label: "DM" },
];

function resolveThreadsTabs(allowedTabs, initialTab) {
  const visibleTabs =
    Array.isArray(allowedTabs) && allowedTabs.length > 0
      ? THREADS_TABS.filter((item) => allowedTabs.includes(item.id))
      : THREADS_TABS;
  const resolvedInitialTab = visibleTabs.some((item) => item.id === initialTab)
    ? initialTab
    : visibleTabs[0]?.id || "agent";
  return { visibleTabs, resolvedInitialTab };
}

export default function ThreadsDashboard({
  automation,
  onManageAccounts,
  initialTab = "agent",
  allowedTabs = null,
}) {
  const { visibleTabs, resolvedInitialTab } = resolveThreadsTabs(allowedTabs, initialTab);
  const [tab, setTab] = useState(resolvedInitialTab);
  const [reader, setReader] = useState(null);
  const unavailable = !automation?.ready || Boolean(automation?.status?.isAnyRunning);

  return (
    <section aria-label="Threads" className={styles.threads}>
      <div className={styles.workspaceNav}>
        {visibleTabs.length > 1 && (
          <div role="group" aria-label="Bagian Threads" className={styles.tabs}>
            {visibleTabs.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={tab === item.id}
                onClick={() => setTab(item.id)}
              >
                {item.label}
              </button>
            ))}
          </div>
        )}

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
