import { RefreshCw, Store } from "lucide-react";
import Sidebar from "./Sidebar";
import GlobalConsole from "./GlobalConsole";

const GLOBAL_REFRESH_TABS = new Set(["workspace", "accounts", "analytics", "workspaces"]);

const MODE_LABELS = {
  all: "Semua",
  marketplace: "Marketplace",
  viral: "Share Grup",
  comment: "Komentar",
  sundul: "Sundul",
  threads: "Threads",
  dm: "DM",
  instagram: "Instagram",
  x: "X",
  chat: "Chat",
  agent: "Cari Pembeli",
  scraper: "Ambil FB",
};

function getQueueStatusMeta(automation) {
  if (!automation) return null;
  if (automation.error) {
    return {
      pillClass: "ui-pill ui-pill--err top-bar-queue-pill",
      dotClass: "ui-dot ui-dot--err",
      label: "Bot Offline",
      title: `${automation.error} — Klik buat muat ulang`,
    };
  }
  if (!automation.ready) {
    return {
      pillClass: "ui-pill ui-pill--muted top-bar-queue-pill",
      dotClass: "ui-dot",
      label: "Cek status...",
      title: "Sedang memeriksa antrean — Klik buat muat ulang",
    };
  }
  if (automation.status?.isAnyRunning) {
    const modes = Array.isArray(automation.status.runningModes)
      ? automation.status.runningModes
      : [];
    const modeLabel =
      modes.length > 0 ? modes.map((mode) => MODE_LABELS[mode] || mode).join(", ") : "Bot";
    return {
      pillClass: "ui-pill ui-pill--warn top-bar-queue-pill",
      dotClass: "ui-dot ui-dot--warn",
      label: `Jalan: ${modeLabel}`,
      title: `Bot lagi jalan (${modeLabel}) — Klik buat segarkan`,
    };
  }
  return {
    pillClass: "ui-pill ui-pill--ok top-bar-queue-pill",
    dotClass: "ui-dot ui-dot--ok",
    label: "Siap",
    title: "Bot siap dipakai — Klik buat segarkan",
  };
}

export default function Layout({
  activeTab,
  setActiveTab,
  title,
  subtitle,
  onRefresh,
  groups = [],
  selectedGroupId = null,
  onSelectGroup = null,
  onManageStores = null,
  automation = null,
  children,
}) {
  const safeGroups = Array.isArray(groups) ? groups : [];
  const activeGroup =
    selectedGroupId !== null && selectedGroupId !== undefined && selectedGroupId !== ""
      ? safeGroups.find((g) => String(g.id) === String(selectedGroupId)) || null
      : null;

  const queueMeta = getQueueStatusMeta(automation);
  const showGlobalRefresh = GLOBAL_REFRESH_TABS.has(activeTab) && typeof onRefresh === "function";

  return (
    <div className="app-container">
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        groups={safeGroups}
        selectedGroupId={selectedGroupId}
        onSelectGroup={onSelectGroup}
        onManageStores={onManageStores}
      />

      <main className={`main-content${activeTab === "agent" ? " agent-main-content" : ""}`}>
        <header className="top-bar">
          <div className="top-bar-title">
            <h1 title={subtitle || undefined}>{title}</h1>
            {activeGroup && (
              <span
                className="ui-pill ui-pill--muted top-bar-store-chip"
                title={`Toko aktif: ${activeGroup.name}`}
              >
                <Store size={12} aria-hidden="true" />
                <span>{activeGroup.name}</span>
              </span>
            )}
          </div>

          {(queueMeta || showGlobalRefresh) && (
            <div className="top-bar-actions">
              {queueMeta && (
                <button
                  type="button"
                  className={queueMeta.pillClass}
                  onClick={() => automation.refresh?.()}
                  title={queueMeta.title}
                >
                  <span className={queueMeta.dotClass} aria-hidden="true" />
                  <span className="top-bar-queue-text">{queueMeta.label}</span>
                </button>
              )}
              {showGlobalRefresh && (
                <button
                  type="button"
                  className="top-bar-icon-btn"
                  onClick={onRefresh}
                  title="Segarkan"
                  aria-label="Segarkan"
                >
                  <RefreshCw size={15} aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </header>

        {children}
      </main>
      <GlobalConsole />
    </div>
  );
}
