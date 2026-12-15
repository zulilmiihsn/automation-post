import { useState } from "react";
import { ArrowUpRight, Search, MessageCircle } from "lucide-react";
import ThreadsAgentPanel from "../components/ThreadsAgentPanel";
import ThreadsInteractionHistory from "../components/ThreadsInteractionHistory";
import ThreadsSearchModal from "../components/ThreadsSearchModal";
import ThreadsConversationModal from "../components/ThreadsConversationModal";
import ThreadsDmPanel from "../components/threads/ThreadsDmPanel";
import { ThreadsIcon } from "../components/ui/BrandIcons";
import styles from "./ThreadsDashboard.module.css";

const modeLabels = {
  all: "otomasi gabungan",
  marketplace: "Marketplace",
  viral: "share grup",
  comment: "komentar Facebook",
  sundul: "sundul",
  threads: "Threads",
  dm: "DM Threads",
  instagram: "Instagram",
  x: "X",
  chat: "chat",
  agent: "agent Facebook",
  scraper: "scraper",
};
export default function ThreadsDashboard({ automation, onManageAccounts, onManageProducts }) {
  const [tab, setTab] = useState("agent");
  const [reader, setReader] = useState(null);
  const unavailable = !automation.ready || automation.status.isAnyRunning;
  const queueLabel = !automation.ready
    ? automation.error
      ? "Status antrean belum tersedia"
      : "Memeriksa antrean…"
    : automation.status.isAnyRunning
      ? "Antrean sedang dipakai"
      : "Antrean tersedia";
  const running = automation.status?.runningModes
    .map((mode) => modeLabels[mode] || "otomasi lain")
    .join(", ");
  return (
    <section aria-labelledby="threads-workspace-title" className={styles.threads}>
      <header className={styles.pageHeading}>
        <div>
          <h2 id="threads-workspace-title">
            <ThreadsIcon size={20} style={{ verticalAlign: "-4px", marginRight: 8 }} />
            Ruang kerja Threads
          </h2>
          <p>Agent, riwayat, DM &amp; baca feed Threads.</p>
        </div>
        <div className={styles.quickLinks}>
          {onManageAccounts && (
            <button type="button" onClick={onManageAccounts}>
              Kelola akun <ArrowUpRight size={15} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
          {onManageProducts && (
            <button type="button" onClick={onManageProducts}>
              Posting & jadwal di Produk{" "}
              <ArrowUpRight size={15} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
        </div>
      </header>
      <div className={styles.pathGuide} aria-label="Jalur publish Threads">
        <div className={styles.pathCard}>
          <div className={styles.pathCardHead}>
            <strong>Playwright · Browser lokal</strong>
            <span className={styles.pathTag}>Aktif di dashboard</span>
          </div>
          <div className={styles.specPills}>
            <span>Login &amp; agent</span>
            <span>Baca feed</span>
            <span>Post lokal</span>
            <span>PC menyala</span>
          </div>
        </div>
        <div className={styles.pathCard}>
          <div className={styles.pathCardHead}>
            <strong>Cloudflare Worker · API resmi</strong>
            <span className={styles.pathTag}>Terpisah · CLI</span>
          </div>
          <div className={styles.specPills}>
            <code>scripts/push-threads.js</code>
            <span>OAuth D1</span>
            <span>Cron 15m</span>
            <span>250 post/24j</span>
          </div>
        </div>
      </div>
      <div
        className={styles.queueBar}
        data-state={
          !automation.ready ? "unknown" : automation.status.isAnyRunning ? "busy" : "idle"
        }
        role="status"
      >
        <div className={styles.queueMessage}>
          <span className={styles.stateDot} data-busy={unavailable || undefined} />
          <div>
            <strong>{queueLabel}</strong>
            <span>
              {automation.error ||
                (running
                  ? `Proses aktif: ${running}. Hanya satu otomasi dapat berjalan pada satu waktu.`
                  : automation.ready
                    ? "Tidak ada otomasi lain yang terdeteksi berjalan."
                    : "Kontrol mulai akan tersedia setelah status berhasil dimuat.")}
            </span>
          </div>
        </div>
        <button type="button" className={styles.textButton} onClick={automation.refresh}>
          Perbarui status antrean
        </button>
      </div>
      <div className={styles.workspaceNav}>
        <div role="group" aria-label="Bagian agent" className={styles.tabs}>
          <button type="button" aria-pressed={tab === "agent"} onClick={() => setTab("agent")}>
            Agent Threads
          </button>
          <button type="button" aria-pressed={tab === "history"} onClick={() => setTab("history")}>
            Riwayat Threads
          </button>
          <button type="button" aria-pressed={tab === "dm"} onClick={() => setTab("dm")}>
            DM Threads
          </button>
        </div>
        <div className={styles.readerActions} aria-label="Alat baca Threads">
          <button type="button" disabled={unavailable} onClick={() => setReader("feed")}>
            <Search size={16} strokeWidth={1.7} aria-hidden="true" /> Baca Threads
          </button>
          <button type="button" disabled={unavailable} onClick={() => setReader("conversation")}>
            <MessageCircle size={16} strokeWidth={1.7} aria-hidden="true" /> Baca Percakapan
          </button>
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
